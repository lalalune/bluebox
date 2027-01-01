import { CoreSpec, Voice, type ConsoleSnapshot } from "@bluebox/core";
import { Alert, Button, Card, CardTitle, Checkbox, Field, Input, Label, Select, cn } from "@repo/ui";
import { useState, type FormEvent } from "react";
import type { ConsoleActions, VoiceAuditionState } from "../useConsole.ts";

function engineShortLabel(engine: Voice.VoiceEngineKind): string {
  switch (engine) {
    case "EngineParadee":
      return "Paradee-8M";
    case "EngineKokoro":
      return "Kokoro-82M";
    case "EngineQwenClone":
      return "Pocket-TTS / Qwen3-TTS";
    case "EngineFluidAudio":
      return "FluidAudio";
    case "EngineCartesiaCloud":
      return "Cartesia Cloud";
  }
}

function VoiceCloneCard({
  snapshot,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}) {
  const [cloneName, setCloneName] = useState("");
  const [cloneLang, setCloneLang] = useState("en-US");
  const [clip, setClip] = useState<File | null>(null);
  const [cloneAccess, setCloneAccess] = useState<Voice.VoiceAccess>("VoicePrivate");
  const [speakerConsent, setSpeakerConsent] = useState(false);

  const canCloneNow =
    clip !== null &&
    cloneName.trim() !== "" &&
    cloneLang.trim() !== "" &&
    speakerConsent &&
    Voice.canCloneVoice(
      snapshot.voice,
      `clone_preview_${String(snapshot.voice.voices.length + 1)}`,
      cloneName.trim(),
      "EngineQwenClone",
      cloneLang.trim(),
      cloneAccess,
      speakerConsent,
    );

  const handleCloneSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCloneNow) return;
    actions.cloneVoice({
      clip,
      name: cloneName.trim(),
      language: cloneLang.trim(),
      access: cloneAccess,
    });
    setCloneName("");
    setClip(null);
    setSpeakerConsent(false);
    event.currentTarget.reset();
  };

  return (
    <Card className="gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Consent-Gated Voice Clone</CardTitle>
        <span className="font-mono text-xs text-muted-foreground">Consent Required</span>
      </div>

      <form onSubmit={handleCloneSubmit} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="bluebox-clone-name" className="text-xs text-muted-foreground">
              Voice Name
            </Label>
            <Input
              id="bluebox-clone-name"
              aria-label="Cloned voice name"
              placeholder="Studio Narrator"
              value={cloneName}
              onChange={(event) => setCloneName(event.target.value)}
              className="text-xs"
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="bluebox-clone-lang" className="text-xs text-muted-foreground">
              Language
            </Label>
            <Input
              id="bluebox-clone-lang"
              aria-label="Cloned voice language"
              placeholder="en-US"
              value={cloneLang}
              onChange={(event) => setCloneLang(event.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Input
            type="file"
            accept="audio/*"
            aria-label="Voice sample audio file"
            onChange={(event) => setClip(event.target.files?.[0] ?? null)}
            className="text-xs"
          />

          <select
            aria-label="Clone access visibility"
            value={cloneAccess}
            onChange={(event) =>
              setCloneAccess(event.target.value === "VoicePublic" ? "VoicePublic" : "VoicePrivate")
            }
            className={cn(
              "h-11 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground",
              focusRing,
            )}
          </Field>

          <Field label="Language">
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="en-US"
                value={cloneLang}
                onChange={(event) => setCloneLang(event.target.value)}
                className="font-mono"
              />
            )}
          </Field>
        </div>

        <Field label="Voice Sample">
          {(control) => (
            <Input {...control} type="file" accept="audio/*" onChange={(event) => setClip(event.target.files?.[0] ?? null)} />
          )}
        </Field>

        <Field label="Who Can Use It">
          {(control) => (
            <Select
              {...control}
              value={cloneAccess}
              onChange={(event) => setCloneAccess(event.target.value === "VoicePublic" ? "VoicePublic" : "VoicePrivate")}
            >
              <option value="VoicePrivate">Private (Local Only)</option>
              <option value="VoicePublic">Public Catalog</option>
            </Select>
          )}
        </Field>

        <Label htmlFor="bluebox-speaker-consent" className="cursor-pointer text-xs">
          <Checkbox
            id="bluebox-speaker-consent"
            checked={speakerConsent}
            onCheckedChange={(checked) => setSpeakerConsent(checked === true)}
          />
          <span>The speaker agreed to this copy of their voice</span>
        </Label>

        <Button type="submit" size="sm" disabled={!canCloneNow}>
          Clone Voice
        </Button>
      </form>
    </Card>
  );
}

export function VoiceLabPanel({
  snapshot,
  audition,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly audition: VoiceAuditionState;
  readonly actions: ConsoleActions;
}) {
  const [auditionText, setAuditionText] = useState("Bluebox local voice check.");
  const activeVoices = snapshot.voice.voices.filter((v) => v.active);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-5">
        <Card className="gap-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Engine Readiness</CardTitle>
            <span className="rounded-md border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground">
              {snapshot.voice.daemonStatus.replace("Daemon", "")}
            </span>
          </div>

          <ul className="flex flex-col gap-2">
            {snapshot.metadata.engines.map((engine) => (
              <li
                key={engine.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 rounded-full", engine.ready ? "bg-ok" : "bg-muted-foreground")}
                    />
                    {engine.label}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">{engine.detail}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 font-mono text-xs">
                  <span className="rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-secondary-foreground">
                    {engine.role.toUpperCase()}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <VoiceCloneCard snapshot={snapshot} actions={actions} />
      </div>

      <Card className="gap-4 p-5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Voice Catalog</CardTitle>
          <span className="font-mono text-xs text-muted-foreground">{activeVoices.length} active voices</span>
        </div>

        <Field label="Audition Phrase" hint="Sent to POST /tts/bytes">
          {(control) => (
            <Input {...control} autoComplete="off" value={auditionText} onChange={(event) => setAuditionText(event.target.value)} />
          )}
        </Field>

        {audition.message !== "" ? (
          <Alert
            variant={
              audition.status === "error"
                ? "destructive"
                : audition.status === "playing"
                  ? "ok"
                  : "info"
            }
          >
            {audition.message}
          </Alert>
        ) : null}

        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {activeVoices.map((voice) => {
            const isLocal = Voice.isLocalVoiceEngine(voice.engine);
            const streamable = CoreSpec.voiceSupportsLocalStreaming(voice.engine);
            const canDelete = Voice.canDeleteVoice(snapshot.voice, voice.voiceId);
            const isAuditioning = audition.voiceId === voice.voiceId && audition.status === "loading";
            return (
              <li
                key={voice.voiceId}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm font-semibold text-foreground">{voice.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{voice.voiceId}</span>
                  </div>
                  <span className="shrink-0 rounded-sm border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs text-secondary-foreground">
                    {voice.language}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  <span>{engineShortLabel(voice.engine)}</span>
                  <span>·</span>
                  <span className={isLocal ? "text-ok" : "text-info"}>
                    {streamable ? "Streaming" : isLocal ? "Local" : "Cloud"}
                  </span>
                  {voice.cloned ? (
                    <>
                      <span>·</span>
                      <span className="text-info">Cloned (Consented)</span>
                    </>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    loading={isAuditioning}
                    onClick={() => actions.auditionVoice(voice.voiceId, auditionText)}
                  >
                    Audition Voice
                  </Button>
                  {voice.cloned ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!canDelete}
                      onClick={() => actions.deleteVoice(voice.voiceId)}
                    >
                      Retire
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
