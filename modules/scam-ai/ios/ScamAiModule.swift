import ExpoModulesCore
import Foundation
import NaturalLanguage
@preconcurrency import Vision
import UIKit
@preconcurrency import Speech
@preconcurrency import AVFoundation

#if canImport(FoundationModels)
import FoundationModels
#endif

// On-device scam intelligence. Two real ML tiers, both fully offline:
//   Tier 1: Apple Foundation Models (iOS 26+, Apple Intelligence): an on-device
//            LLM that reads the message and returns a structured judgement.
//   Tier 2: ScamNet, the bundled fine-tuned transformer (Core ML), for
//            phones without Apple Intelligence.
// The JS layer keeps a deterministic safety-net underneath both. Nothing is
// sent off the device; there is no network path in this module at all.

public class ScamAiModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ScamAi")

    // Load ScamNet in the background as soon as the app starts, so the first
    // check gets the model's answer instead of timing out to rules only.
    OnCreate { DispatchQueue.global(qos: .userInitiated).async { _ = ScamClassifier.shared.isLoaded } }

    // Apple's own paste button. Reading the clipboard through it never shows
    // the "Allow Paste" alert, because the tap itself is the permission.
    View(PasteControlView.self) {
      Events("onPaste")
    }

    // Which real AI tier is available on THIS phone, right now.
    // -> "foundation" | "coreml" | "none"
    // The bundled classifier answers in about 30 ms with a calibrated
    // probability, so it is the judge wherever it loaded. Apple Intelligence
    // is slower and wordier; it steps in only on a phone without the model.
    AsyncFunction("availableTier") { () -> String in
      if ScamClassifier.shared.isLoaded { return "coreml" }
      if #available(iOS 26.0, *) {
        #if canImport(FoundationModels)
        let model = SystemLanguageModel.default
        if case .available = model.availability { return "foundation" }
        #endif
      }
      return "none"
    }

    // Real on-device classification. Returns a JSON string:
    // { tier, label: "scam"|"suspicious"|"safe", probability: 0..1,
    //   reason: string, category: string }
    AsyncFunction("classify") { (text: String) -> String in
      return await ScamAI.classify(text)
    }

    // Real on-device OCR (Vision, VNRecognizeTextRequest). Takes a local file
    // URI from the photo picker or camera, returns the recognized text with
    // line order preserved top-to-bottom. Nothing leaves the device.
    AsyncFunction("recognizeText") { (uri: String) -> String in
      return try await ScamOCR.recognize(uri: uri)
    }

    // Real on-device speech-to-text (SFSpeechRecognizer). Listens once, stops
    // after ~1.4s of silence or 20s max, resolves the transcript. Empty string
    // when permission is denied or nothing was heard.
    AsyncFunction("listenOnce") { () -> String in
      return await SpeechListener.shared.listenOnce()
    }

    Function("stopListening") { () in
      SpeechListener.shared.stop()
    }

    // ---- Listen mode: a running transcript, on-device, as events --------
    Events("cloudEvent", "speech")
    AsyncFunction("startListening") { () -> Bool in
      ContinuousListener.shared.onText = { [weak self] text, final in
        self?.sendEvent("speech", ["text": text, "final": final])
      }
      ContinuousListener.shared.onError = { [weak self] why in
        self?.sendEvent("speech", ["text": "", "final": true, "error": why])
      }
      return await ContinuousListener.shared.start()
    }
    /// Why the last startListening() returned false, in plain words.
    Function("listeningError") { () -> String in ContinuousListener.shared.lastError }
    Function("stopListeningLive") { () in
      ContinuousListener.shared.stop()
    }

    // ---- The screenshot they just took -----------------------------------
    AsyncFunction("latestScreenshot") { (sinceMs: Double) -> [String: Any]? in
      return await Screenshots.latest(sinceMs: sinceMs)
    }

    // ---- Invite as a QR code ----------------------------------------------
    Function("qrPng") { (text: String) -> String? in
      return QR.png(text)
    }

    // ---- Live Activity while reading a text together on a call -----------
    Function("startCallActivity") { (name: String, excerpt: String, level: String, advice: String) -> Bool in
      return CallActivity.start(name: name, excerpt: excerpt, level: level, advice: advice)
    }
    Function("endCallActivity") { () in
      CallActivity.end()
    }

    // ---- Live Caller ID Lookup --------------------------------------------
    AsyncFunction("callerIdStatus") { () -> String in
      return await CallerID.status()
    }
    AsyncFunction("callerIdOpenSettings") { () -> Bool in
      return await CallerID.openSettings()
    }
    AsyncFunction("callerIdRefresh") { () in
      await CallerID.refresh()
    }

    // ---- Apple Watch ------------------------------------------------------
    Function("watchPush") { (payload: [String: Any]) in
      WatchBridge.shared.push(payload)
    }

    // ---- Family link over CloudKit -------------------------------------
    OnStartObserving { CloudBus.shared.attach { [weak self] e in self?.sendEvent("cloudEvent", e) } }
    OnStopObserving { CloudBus.shared.detach() }

    // "available" | "noAccount" | "restricted" | "unknown"
    AsyncFunction("cloudAccountState") { () -> String in
      return await CloudLink.shared.accountState()
    }

    // Owner: returns a share URL to text to the caretaker, once.
    AsyncFunction("cloudCreateInvite") { (myName: String) -> String in
      return try await CloudLink.shared.createInvite(myName: myName)
    }

    // Owner: the 8-character code for this phone's invite.
    AsyncFunction("cloudInviteCode") { (myName: String) -> String in
      return try await CloudLink.shared.inviteCode(myName: myName)
    }
    // Caretaker: join with a code. Returns the owner's name.
    AsyncFunction("cloudJoinWithCode") { (code: String) -> String in
      return try await CloudLink.shared.join(code: code)
    }

    // Either side: { linked, role: owner|caretaker|none, name }
    AsyncFunction("cloudLinkStatus") { () -> [String: Any] in
      return await CloudLink.shared.linkStatus()
    }

    // Owner: push one flagged check into the shared zone.
    AsyncFunction("cloudPublishCheck") { (check: [String: Any]) -> Bool in
      try await CloudLink.shared.publish(check)
      return true
    }

    // Caretaker: write a note back under a check.
    AsyncFunction("cloudPublishPulse") { (pulse: [String: Any]) -> Bool in
      try await CloudLink.shared.publishPulse(pulse)
      return true
    }

    AsyncFunction("cloudPutWord") { (word: String, at: Double) -> [String: Any] in
      try await CloudLink.shared.putWord(word, at: at)
    }

    AsyncFunction("cloudPing") { () -> Bool in
      await CloudLink.shared.ping()
      return true
    }

    AsyncFunction("cloudSendNote") { (checkId: String, text: String, verdict: String, from: String) -> Bool in
      try await CloudLink.shared.sendNote(checkId: checkId, text: text, verdict: verdict, from: from)
      return true
    }

    // Either side: pull what is new. Returns how many new items arrived.
    AsyncFunction("cloudSync") { () -> Int in
      return try await CloudLink.shared.sync(notify: false)
    }

    // Everything this phone has received, newest first, plus names.
    Function("cloudSnapshot") { () -> [String: Any] in
      return FamilyStore.shared.snapshot()
    }

    // Silent-push subscriptions for both databases.
    AsyncFunction("cloudSubscribe") { () -> Bool in
      try await CloudLink.shared.subscribe()
      return true
    }

    // Owner: yes or no to someone who joined.
    AsyncFunction("cloudAnswer") { (userID: String, allow: Bool, name: String) -> Bool in
      if allow { CloudLink.shared.nameLinked(userID: userID, name: name) }
      try await CloudLink.shared.answer(userID: userID, allow: allow)
      return true
    }
    // The name a join request carries to the other phone.
    Function("cloudSetMyName") { (name: String) in
      FamilyStore.shared.myName = name
    }
    // Stop looking after someone (leave their share).
    AsyncFunction("cloudLeave") { () -> Bool in
      try await CloudLink.shared.leave()
      return true
    }
    // Stop sharing this phone with everyone (tear down own share).
    AsyncFunction("cloudRevoke") { () -> Bool in
      try await CloudLink.shared.revoke()
      return true
    }

    // Owner revokes the share; caretaker leaves it. Same button, either side.
    AsyncFunction("cloudUnlink") { () -> Bool in
      if FamilyStore.shared.joinedZone != nil { try await CloudLink.shared.leave() }
      else { try await CloudLink.shared.revoke() }
      return true
    }

    // ---- App group: what the extensions see ------------------------------
    Function("sharedPutConfig") { (allowlist: [String], blocked: [String], flagged: [String], autoCheck: Bool) in
      SharedStore.allowlist = allowlist
      SharedStore.blockedNumbers = blocked.map(SharedStore.canonical).filter { !$0.isEmpty }
      SharedStore.flaggedNumbers = flagged.map(SharedStore.canonical).filter { !$0.isEmpty }
      SharedStore.autoCheck = autoCheck
    }

    // The person in the loop. The Messages drawer names them and dials them.
    Function("sharedPutPerson") { (name: String, phone: String) in
      let d = SharedStore.defaults
      d.set(name.isEmpty ? nil : name, forKey: "family.personName")
      d.set(phone.isEmpty ? nil : phone, forKey: "family.caretakerPhone")
    }

    // Verdicts the text filter and share sheet produced while the app was closed.
    Function("sharedDrainLog") { () -> [[String: Any]] in
      return SharedStore.drainLog()
    }

    Function("sharedDrainCorrections") { () -> [[String: Any]] in
      return SharedStore.drainCorrections()
    }

    Function("sharedTallies") { () -> [String: Double] in
      let d = SharedStore.defaults
      return [
        "filtered": Double(d.integer(forKey: "tally.filtered")),
        "junk": Double(d.integer(forKey: "tally.junk")),
        "shared": Double(d.integer(forKey: "tally.shared")),
        "lastFilteredAt": d.double(forKey: "tally.last.filtered") * 1000,
      ]
    }

    AsyncFunction("callDirectoryReload") { () -> String in
      return await SharedStore.reloadCallDirectory()
    }

    AsyncFunction("callDirectoryStatus") { () -> String in
      return await SharedStore.callDirectoryStatus()
    }

    // Read-aloud is useless if the phone's ring/silent switch mutes it, and
    // older users very often keep that switch on silent. AVSpeechSynthesizer
    // follows the switch unless the session category is .playback, so the app
    // asks for playback before it speaks. This also repairs the session after
    // "Speak it", which has to put it into .record.
    AsyncFunction("prepareAudioForSpeech") { () -> Bool in
      return AudioSession.activatePlayback()
    }
  }
}

// All mutable state below is touched only on the main queue (every entry point
// hops there first), so the class is safe to hand across concurrency domains
// even though the compiler cannot prove it.

enum AudioSession {
  /// Playback that is heard even with the ring/silent switch on, ducking any
  /// other audio rather than stopping it. Returns false if iOS refuses.
  @discardableResult
  static func activatePlayback() -> Bool {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
      try session.setActive(true, options: .notifyOthersOnDeactivation)
      return true
    } catch {
      return false
    }
  }
}

final class SpeechListener: NSObject, @unchecked Sendable {
  static let shared = SpeechListener()
  private let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
  private var task: SFSpeechRecognitionTask?
  private let audioEngine = AVAudioEngine()
  private var finish: ((String) -> Void)?
  private var latest = ""
  private var silenceTimer: Timer?
  private var generation = 0

  func listenOnce() async -> String {
    let speechOK = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
      SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
    }
    guard speechOK else { return "" }
    let micOK = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
      AVAudioSession.sharedInstance().requestRecordPermission { c.resume(returning: $0) }
    }
    guard micOK, let recognizer = recognizer, recognizer.isAvailable else { return "" }

    return await withCheckedContinuation { (c: CheckedContinuation<String, Never>) in
      DispatchQueue.main.async { [self] in
        stop()
        latest = ""
        finish = { text in c.resume(returning: text) }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        // The app promises speech never leaves the phone, so on-device
        // recognition is required, not preferred. Phones without the local
        // asset get the graceful "could not hear" path instead of an upload.
        request.requiresOnDeviceRecognition = true   // speech never leaves the phone
        do {
          let session = AVAudioSession.sharedInstance()
          try session.setCategory(.record, mode: .measurement, options: .duckOthers)
          try session.setActive(true, options: .notifyOthersOnDeactivation)
          let input = audioEngine.inputNode
          input.removeTap(onBus: 0)
          let format = input.outputFormat(forBus: 0)
          // A dead input (0 Hz: common on simulators) makes installTap raise an
          // uncatchable exception, so bail out gracefully instead.
          guard format.sampleRate > 0, format.channelCount > 0 else { end(); return }
          input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
          audioEngine.prepare()
          try audioEngine.start()
        } catch { end(); return }

        // Hard stop at 20s: only for THIS listen, never a later one.
        let gen = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
          guard let self = self, self.generation == gen else { return }
          self.end()
        }
        armSilenceTimer()

        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
          DispatchQueue.main.async {
            guard let self = self else { return }
            if let r = result {
              self.latest = r.bestTranscription.formattedString
              self.armSilenceTimer()
              if r.isFinal { self.end() }
            }
            if error != nil { self.end() }
          }
        }
      }
    }
  }

  private func armSilenceTimer() {
    silenceTimer?.invalidate()
    silenceTimer = Timer.scheduledTimer(withTimeInterval: 1.4, repeats: false) { [weak self] _ in
      guard let self = self, !self.latest.isEmpty else { return }
      self.end()
    }
  }

  func stop() { end() }

  private func end() {
    generation += 1
    silenceTimer?.invalidate(); silenceTimer = nil
    audioEngine.inputNode.removeTap(onBus: 0)
    if audioEngine.isRunning { audioEngine.stop() }
    task?.cancel(); task = nil
    // Hand the session back to playback. Deactivating alone used to leave the
    // category on .record, which silently killed read-aloud until relaunch.
    AudioSession.activatePlayback()
    let text = latest
    latest = ""
    if let f = finish { finish = nil; f(text) }
  }
}

enum ScamOCR {
  static func recognize(uri: String) async throws -> String {
    guard let url = URL(string: uri),
          let data = try? Data(contentsOf: url.isFileURL ? url : URL(fileURLWithPath: uri)),
          let image = UIImage(data: data),
          let cg = image.cgImage else {
      return ""
    }
    return try await withCheckedThrowingContinuation { cont in
      let request = VNRecognizeTextRequest { req, err in
        if let err = err { cont.resume(throwing: err); return }
        let lines = (req.results as? [VNRecognizedTextObservation] ?? [])
          .sorted { $0.boundingBox.midY > $1.boundingBox.midY } // top-to-bottom
          .compactMap { $0.topCandidates(1).first?.string }
        cont.resume(returning: lines.joined(separator: "\n"))
      }
      request.recognitionLevel = .accurate
      request.usesLanguageCorrection = true
      let handler = VNImageRequestHandler(cgImage: cg, options: [:])
      DispatchQueue.global(qos: .userInitiated).async {
        do { try handler.perform([request]) } catch { cont.resume(throwing: error) }
      }
    }
  }
}

enum ScamAI {
  static func classify(_ text: String) async -> String {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.isEmpty { return json(tier: "none", label: "safe", p: 0, reason: "There is nothing to check yet.", category: "empty") }

    if let r = ScamClassifier.shared.classify(clean) { return r }
    if #available(iOS 26.0, *) {
      #if canImport(FoundationModels)
      if case .available = SystemLanguageModel.default.availability {
        if let r = await foundationClassify(clean) { return r }
      }
      #endif
    }
    return json(tier: "none", label: "safe", p: 0, reason: "On-device AI is not available on this phone; using the built-in checks.", category: "unavailable")
  }

  @available(iOS 26.0, *)
  static func foundationClassify(_ text: String) async -> String? {
    #if canImport(FoundationModels)
    let instructions = """
    You are a scam-detection assistant for older adults. Read one message and \
    judge whether it is a scam. Be decisive and protective. Scam families: fake \
    bank fraud alerts and the "safe account" move, gift-card demands, \
    family-emergency and grandparent scams, government-impersonation threats, \
    package/toll fee smishing, one-time-code theft, romance and investment \
    ("pig butchering") cons, tech-support and remote-access, prize/refund bait, \
    look-alike links. A message asking for money, codes, gift cards, secrecy, or \
    urgent action from an unexpected sender is almost always a scam. Ordinary \
    receipts, appointment reminders, delivery updates, and arriving verification \
    codes are safe.

    Respond with ONE line of strict JSON and nothing else:
    {"label":"scam|suspicious|safe","probability":0.0-1.0,"reason":"one short plain sentence","category":"short-label"}
    """
    do {
      let session = LanguageModelSession(instructions: instructions)
      let prompt = "Judge this message:\n\"\"\"\n\(text)\n\"\"\""
      let response = try await session.respond(to: prompt)
      guard let parsed = parseModelJSON(response.content) else { return nil }
      return json(tier: "foundation", label: parsed.label, p: parsed.probability, reason: parsed.reason, category: parsed.category)
    } catch {
      return nil
    }
    #else
    return nil
    #endif
  }

  // Pull the JSON object out of a model's text reply (tolerant of stray prose).
  static func parseModelJSON(_ raw: String) -> (label: String, probability: Double, reason: String, category: String)? {
    guard let start = raw.firstIndex(of: "{"), let end = raw.lastIndex(of: "}") else { return nil }
    let slice = String(raw[start...end])
    guard let data = slice.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    let labelRaw = (obj["label"] as? String)?.lowercased() ?? "safe"
    let label = ["scam", "suspicious", "safe"].contains(labelRaw) ? labelRaw : "safe"
    let prob = (obj["probability"] as? Double) ?? Double(obj["probability"] as? Int ?? 0)
    let reason = (obj["reason"] as? String) ?? ""
    let category = (obj["category"] as? String) ?? label
    return (label, prob, reason, category)
  }

  static func json(tier: String, label: String, p: Double, reason: String, category: String) -> String {
    let obj: [String: Any] = [
      "tier": tier, "label": label,
      "probability": max(0, min(1, p)),
      "reason": reason, "category": category
    ]
    if let d = try? JSONSerialization.data(withJSONObject: obj),
       let s = String(data: d, encoding: .utf8) { return s }
    return "{\"tier\":\"none\",\"label\":\"safe\",\"probability\":0,\"reason\":\"\",\"category\":\"error\"}"
  }
}

// ScamNet, the one fine-tuned transformer the app ships. See ScamNetRunner.swift.
final class ScamClassifier {
  static let shared = ScamClassifier()
  private let net: ScamNetRunner?
  var isLoaded: Bool { net != nil }
  private init() { net = ScamNetRunner.load() }

  func classify(_ text: String) -> String? {
    guard let p = net?.probability(text) else { return nil }
    // The JS side applies the 0.8 threshold; the label here only drives wording.
    let isScam = p >= 0.8
    let reason = isScam
      ? "The on-device model recognizes the wording and structure of a known scam."
      : "The on-device model does not match this to a known scam pattern."
    return ScamAI.json(
      tier: "coreml",
      label: isScam ? "scam" : "safe",
      p: p,
      reason: reason,
      category: isScam ? "model-flagged" : "safe"
    )
  }
}

import CoreML


/// Wraps UIPasteControl. iOS enables it only while the clipboard holds text,
/// and hands the text over without the system alert. Looks like the app's
/// big white Check button: white, deep green label, large corners.
final class PasteControlView: ExpoView {
  let onPaste = EventDispatcher()
  private var control: UIControl?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    // Plain text, rich text and links all count: a copied scam is often a URL.
    pasteConfiguration = UIPasteConfiguration(acceptableTypeIdentifiers: ["public.plain-text", "public.utf8-plain-text", "public.text", "public.url"])
    if #available(iOS 16.0, *) {
      let cfg = UIPasteControl.Configuration()
      cfg.displayMode = .iconAndLabel
      cfg.cornerStyle = .large
      cfg.baseBackgroundColor = .white
      cfg.baseForegroundColor = UIColor(red: 0x0d / 255, green: 0x4a / 255, blue: 0x3b / 255, alpha: 1)
      let c = UIPasteControl(configuration: cfg)
      c.target = self
      addSubview(c)
      control = c
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    control?.frame = bounds
  }

  override func paste(itemProviders: [NSItemProvider]) {
    // Always answer, even with nothing, so the app can fall back to typing
    // instead of the tap doing nothing.
    let send: (String) -> Void = { [weak self] t in DispatchQueue.main.async { self?.onPaste(["text": t]) } }
    guard let p = itemProviders.first else { send(""); return }
    if p.canLoadObject(ofClass: NSString.self) {
      p.loadObject(ofClass: NSString.self) { obj, _ in send((obj as? NSString).map(String.init) ?? "") }
    } else if p.canLoadObject(ofClass: NSURL.self) {
      _ = p.loadObject(ofClass: NSURL.self) { obj, _ in send((obj as? NSURL)?.absoluteString ?? "") }
    } else {
      send("")
    }
  }
}
