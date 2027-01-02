# Hosted Voice, Local Engines & Synthesis Registry

The voice, the ears and the brain of Bluebox are hosted and work with the person's own key. As a small choice on the person's own computer, asked for by name each time, Bluebox can also manage a warm local voice daemon (`Paradee-8M`, `Kokoro-82M`, `Qwen3-TTS` cloning, `FluidAudio` CoreML, and optional `Cartesia` cloud fallback) alongside local and cloud STT engines (`Phonon-2`, `Faster-Whisper`, `FluidAudio`, and `Cartesia`). Every registered voice has a unique ID, cloned voices require explicit speaker consent, voices cannot be deleted while active synthesis jobs reference them, and completed or failed synthesis jobs remain terminal forever.

## Story: Track daemon readiness and register or clone voices with consent

> As a voice operator, I want to monitor the warm local daemon lifecycle, register built-in voices, clone custom voices only when explicit speaker consent is recorded, and safely retire voices without disrupting in-flight synthesis jobs.

### Voice records have unique IDs, cloned voices require recorded speaker consent, and local vs cloud engines are explicitly classified

The voice registry tracks daemon status (`DaemonCold`, `DaemonWarming`, `DaemonReady`, `DaemonDegraded`), default TTS and STT engines, and uniquely indexed `VoiceRecord` entries. Registering a built-in voice creates an active non-cloned record; cloning a voice requires `speakerConsent == true` and records `consentRecorded == true`. Deleting a voice marks it inactive and is refused while any `JobActive` synthesis job still references that voice. Local TTS and STT engines are strictly distinguished from cloud fallback engines.

```quint
type VoiceEngineKind = EngineParadee | EngineKokoro | EngineQwenClone | EngineFluidAudio | EngineCartesiaCloud
type SttEngineKind = SttPhonon2 | SttFasterWhisper | SttFluidAudio | SttCartesiaCloud
type DaemonStatus = DaemonCold | DaemonWarming | DaemonReady | DaemonDegraded
type VoiceAccess = VoicePublic | VoicePrivate
type SynthesisStatus = JobActive | JobCompleted | JobFailed

type VoiceRecord = {
  voiceId: str,
  name: str,
  engine: VoiceEngineKind,
  language: str,
  cloned: bool,
  access: VoiceAccess,
  consentRecorded: bool,
  active: bool
}

type SynthesisJob = {
  jobId: str,
  voiceId: str,
  status: SynthesisStatus
}

type VoiceState = {
  daemonStatus: DaemonStatus,
  defaultTtsEngine: VoiceEngineKind,
  defaultSttEngine: SttEngineKind,
  voiceIds: Set[str],
  voices: List[VoiceRecord],
  jobIds: Set[str],
  jobs: List[SynthesisJob]
}

pure val initial: VoiceState = {
  daemonStatus: DaemonCold,
  defaultTtsEngine: EngineParadee,
  defaultSttEngine: SttPhonon2,
  voiceIds: Set(),
  voices: List(),
  jobIds: Set(),
  jobs: List()
}

pure val emptyVoice: VoiceRecord = {
  voiceId: "",
  name: "",
  engine: EngineParadee,
  language: "",
  cloned: false,
  access: VoicePrivate,
  consentRecorded: false,
  active: false
}

pure val emptyJob: SynthesisJob = {
  jobId: "",
  voiceId: "",
  status: JobFailed
}

pure val voiceIdValues = Set("af_heart", "clone_voice_1", "")
pure val nameValues = Set("Heart", "Custom Speaker", "")
pure val languageValues = Set("en-US", "fr-FR", "")
pure val jobIdValues = Set("job-1", "job-2", "")

pure def findVoice(voices: List[VoiceRecord], voiceId: str): VoiceRecord =
  voices.select(v => v.voiceId == voiceId).nthOr(0, emptyVoice)

pure def findJob(jobs: List[SynthesisJob], jobId: str): SynthesisJob =
  jobs.select(j => j.jobId == jobId).nthOr(0, emptyJob)

pure def isLocalVoiceEngine(engine: VoiceEngineKind): bool =
  engine != EngineCartesiaCloud

pure def isLocalSttEngine(engine: SttEngineKind): bool =
  engine != SttCartesiaCloud

pure def daemonCanSynthesize(status: DaemonStatus): bool =
  status == DaemonReady or status == DaemonWarming

pure def voiceConsentValid(cloned: bool, consentRecorded: bool): bool =
  cloned implies consentRecorded

pure def canSetDaemonStatus(s: VoiceState, nextStatus: DaemonStatus): bool =
  nextStatus != s.daemonStatus

pure def setDaemonStatus(s: VoiceState, nextStatus: DaemonStatus): VoiceState =
  { ...s, daemonStatus: nextStatus }

pure def canRegisterVoice(
  s: VoiceState,
  voiceId: str,
  name: str,
  engine: VoiceEngineKind,
  language: str,
  access: VoiceAccess
): bool =
  voiceId != "" and name != "" and language != "" and not(s.voiceIds.contains(voiceId))

pure def registerVoice(
  s: VoiceState,
  voiceId: str,
  name: str,
  engine: VoiceEngineKind,
  language: str,
  access: VoiceAccess
): VoiceState =
  {
    ...s,
    voiceIds: s.voiceIds.union(Set(voiceId)),
    voices: s.voices.append({
      voiceId: voiceId,
      name: name,
      engine: engine,
      language: language,
      cloned: false,
      access: access,
      consentRecorded: false,
      active: true
    })
  }

pure def canCloneVoice(
  s: VoiceState,
  voiceId: str,
  name: str,
  engine: VoiceEngineKind,
  language: str,
  access: VoiceAccess,
  speakerConsent: bool
): bool =
  voiceId != "" and
  name != "" and
  language != "" and
  speakerConsent and
  not(s.voiceIds.contains(voiceId))

pure def cloneVoice(
  s: VoiceState,
  voiceId: str,
  name: str,
  engine: VoiceEngineKind,
  language: str,
  access: VoiceAccess,
  speakerConsent: bool
): VoiceState =
  {
    ...s,
    voiceIds: s.voiceIds.union(Set(voiceId)),
    voices: s.voices.append({
      voiceId: voiceId,
      name: name,
      engine: engine,
      language: language,
      cloned: true,
      access: access,
      consentRecorded: speakerConsent,
      active: true
    })
  }

pure def canDeleteVoice(s: VoiceState, voiceId: str): bool =
  s.voiceIds.contains(voiceId) and
  findVoice(s.voices, voiceId).active and
  not(s.jobs.some(j => j.voiceId == voiceId and j.status == JobActive))

pure def deleteVoice(s: VoiceState, voiceId: str): VoiceState =
  {
    ...s,
    voices: s.voices.listMap(v => if (v.voiceId == voiceId) { ...v, active: false } else v)
  }

pure def alwaysVoicesUniqueAndClonesConsented(s: VoiceState): bool =
  s.voices.every(v =>
    v.voiceId != "" and
    v.name != "" and
    v.language != "" and
    s.voiceIds.contains(v.voiceId) and
    s.voices.select(other => other.voiceId == v.voiceId).length() == 1 and
    voiceConsentValid(v.cloned, v.consentRecorded)
  ) and
  s.voiceIds.forall(id => s.voices.some(v => v.voiceId == id))

pure def stepDeletedVoicesStayInactive(before: VoiceState, after: VoiceState): bool =
  before.voices.every(v =>
    not(v.active) implies not(findVoice(after.voices, v.voiceId).active)
  )

pure def lawLocalVoiceEnginesExcludeCloud(engine: VoiceEngineKind): bool =
  isLocalVoiceEngine(engine) iff (engine != EngineCartesiaCloud)

pure def lawLocalSttEnginesExcludeCloud(engine: SttEngineKind): bool =
  isLocalSttEngine(engine) iff (engine != SttCartesiaCloud)

pure def lawClonedVoiceRequiresConsent(consentRecorded: bool): bool =
  not(consentRecorded) implies not(voiceConsentValid(true, consentRecorded))
```

## Story: Run synthesis jobs safely against active voices and a warm daemon

> As a voice client, I want synthesis jobs to start only when the voice is active and the daemon is warming or ready, and to finish permanently as completed or failed without ever restarting.

### Active synthesis jobs reference active voices and terminal jobs stay terminal

Starting a synthesis job requires a unique non-empty `jobId`, an existing `active == true` voice, and `daemonStatus` equal to `DaemonReady` or `DaemonWarming`. Active jobs may transition to `JobCompleted` or `JobFailed`; once terminal, a job never transitions again.

```quint
pure def canStartSynthesis(s: VoiceState, jobId: str, voiceId: str): bool =
  jobId != "" and
  not(s.jobIds.contains(jobId)) and
  s.voiceIds.contains(voiceId) and
  findVoice(s.voices, voiceId).active and
  daemonCanSynthesize(s.daemonStatus)

pure def startSynthesis(s: VoiceState, jobId: str, voiceId: str): VoiceState =
  {
    ...s,
    jobIds: s.jobIds.union(Set(jobId)),
    jobs: s.jobs.append({
      jobId: jobId,
      voiceId: voiceId,
      status: JobActive
    })
  }

pure def canCompleteSynthesis(s: VoiceState, jobId: str): bool =
  s.jobIds.contains(jobId) and findJob(s.jobs, jobId).status == JobActive

pure def completeSynthesis(s: VoiceState, jobId: str): VoiceState =
  {
    ...s,
    jobs: s.jobs.listMap(j => if (j.jobId == jobId) { ...j, status: JobCompleted } else j)
  }

pure def canFailSynthesis(s: VoiceState, jobId: str): bool =
  s.jobIds.contains(jobId) and findJob(s.jobs, jobId).status == JobActive

pure def failSynthesis(s: VoiceState, jobId: str): VoiceState =
  {
    ...s,
    jobs: s.jobs.listMap(j => if (j.jobId == jobId) { ...j, status: JobFailed } else j)
  }

pure def alwaysJobsUniqueAndActiveReferenceActiveVoices(s: VoiceState): bool =
  s.jobs.every(j =>
    j.jobId != "" and
    j.voiceId != "" and
    s.jobIds.contains(j.jobId) and
    s.jobs.select(other => other.jobId == j.jobId).length() == 1 and
    s.voiceIds.contains(j.voiceId) and
    (j.status == JobActive implies findVoice(s.voices, j.voiceId).active)
  ) and
  s.jobIds.forall(id => s.jobs.some(j => j.jobId == id))

pure def stepTerminalJobsStayTerminal(before: VoiceState, after: VoiceState): bool =
  before.jobs.every(j =>
    (j.status == JobCompleted implies findJob(after.jobs, j.jobId).status == JobCompleted) and
    (j.status == JobFailed implies findJob(after.jobs, j.jobId).status == JobFailed)
  )

pure def lawColdOrDegradedDaemonCannotSynthesize(status: DaemonStatus): bool =
  (status == DaemonCold or status == DaemonDegraded) implies not(daemonCanSynthesize(status))

pure def sometimesClonedVoiceSynthesizesAndCompletes(s: VoiceState): bool =
  s.voices.some(v => v.cloned and v.consentRecorded) and s.jobs.some(j => j.status == JobCompleted)

pure def sometimesFailedSynthesisAllowsVoiceDeletion(s: VoiceState): bool =
  s.jobs.some(j => j.status == JobFailed) and s.voices.some(v => not(v.active))

pure val eval_witness_sometimesClonedVoiceSynthesizesAndCompletes = (
  ("setDaemonStatus", DaemonReady),
  ("cloneVoice", "clone_voice_1", "Custom Speaker", EngineQwenClone, "en-US", VoicePrivate, true),
  ("startSynthesis", "job-1", "clone_voice_1"),
  ("completeSynthesis", "job-1")
)

pure val eval_witness_sometimesFailedSynthesisAllowsVoiceDeletion = (
  ("setDaemonStatus", DaemonWarming),
  ("registerVoice", "af_heart", "Heart", EngineParadee, "en-US", VoicePublic),
  ("startSynthesis", "job-1", "af_heart"),
  ("failSynthesis", "job-1"),
  ("deleteVoice", "af_heart")
)
```

## Story: Speak, listen and think with my own Bluebox key

> As a person who uses Bluebox at home, I want to enter my key once and get the voice, the ears and the brain from the hosted service, so that my computer installs no models and is only the bridge to my own phone line.

### Everything that speaks, listens or thinks is hosted, and nothing local steps in for it

A person gets a key on the account page and enters it once at a prompt that does not show it, or sets `BLUEBOX_KEY`. Bluebox keeps the key in the data folder, in a file that only this person can read, and sends it only to the address it was saved with. It never appears in an argument list, a log or a message. Without a key nothing speaks, listens, practices or calls, and one sentence says where to get one. A missing key, an empty wallet or a hosted service that does not answer never starts a local engine instead. The local engines stay as a small choice on the person's own computer: a separate large download that the person names with `--local` each time, and never a setting that stays. The Control Panel of the person's own Bluebox shows that choice in one folded line below the hosted voices, and the website never offers it. Copying a voice is hosted, too, in the way of [Copied Voices](../cloud/voices.md), unless the person asked for the local engines.

```quint
type EngineSource = HostedEngines | LocalEngines | NoEngines

pure def engineSource(hasKey: bool, askedForLocal: bool): EngineSource =
  if (askedForLocal) LocalEngines
  else if (hasKey) HostedEngines
  else NoEngines

pure def lawLocalEnginesRunOnlyWhenAskedForByName(hasKey: bool, askedForLocal: bool): bool =
  (engineSource(hasKey, askedForLocal) == LocalEngines) iff askedForLocal

pure def lawWithoutAKeyNothingStepsIn(askedForLocal: bool): bool =
  not(askedForLocal) implies (engineSource(false, askedForLocal) == NoEngines)
```
