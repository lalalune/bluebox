import { getAgentLink, getHermesSkillLink, type AgentId, type Platform } from "agent-deeplinks";
import antigravityIcon from "agent-deeplinks/icons/antigravity.svg";
import chatgptIcon from "agent-deeplinks/icons/chatgpt.svg";
import claudeCodeIcon from "agent-deeplinks/icons/claude-code.svg";
import claudeIcon from "agent-deeplinks/icons/claude.svg";
import codexIcon from "agent-deeplinks/icons/codex.svg";
import cursorIcon from "agent-deeplinks/icons/cursor.svg";
import grokBotIcon from "agent-deeplinks/icons/grok-bot.svg";
import openclawIcon from "agent-deeplinks/icons/openclaw.svg";
import { Button, cn } from "@repo/ui";
import { CopyButton } from "./CopyButton.tsx";
import { Panel } from "./shared.tsx";

const LAUNCHER_TARGETS: readonly {
  readonly id: AgentId;
  readonly label: string;
  readonly platform: Platform;
  readonly mode: "prompt" | "hermes-skill";
  readonly iconSrc?: string;
  readonly inkOnly?: boolean;
}[] = [
  { id: "antigravity", label: "Antigravity", platform: "desktop", mode: "prompt", iconSrc: antigravityIcon },
  { id: "codex", label: "Codex", platform: "desktop", mode: "prompt", iconSrc: codexIcon, inkOnly: true },
  { id: "claude-code", label: "Claude Code", platform: "desktop", mode: "prompt", iconSrc: claudeCodeIcon },
  { id: "grok-bot", label: "Grok Bot", platform: "desktop", mode: "prompt", iconSrc: grokBotIcon, inkOnly: true },
  { id: "chatgpt", label: "ChatGPT", platform: "web", mode: "prompt", iconSrc: chatgptIcon, inkOnly: true },
  { id: "claude", label: "Claude", platform: "desktop", mode: "prompt", iconSrc: claudeIcon },
  { id: "cursor", label: "Cursor", platform: "desktop", mode: "prompt", iconSrc: cursorIcon, inkOnly: true },
  { id: "openclaw", label: "OpenClaw", platform: "desktop", mode: "prompt", iconSrc: openclawIcon },
  { id: "hermes", label: "Hermes", platform: "desktop", mode: "hermes-skill" },
];

function HermesMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-4 shrink-0">
      <path
        d="M8 2v12M5 4.5C6.2 3.3 9.8 3.3 11 4.5M3.5 6.5c1.6-.9 3-.6 4.5.3 1.5-.9 2.9-1.2 4.5-.3M5.5 10c1-.8 4-.8 5 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AgentLauncherBar({ nodeOrigin }: { readonly nodeOrigin: string }) {
  const cleanOrigin = nodeOrigin.replace(/\/+$/, "");
  const skillUrl = `${cleanOrigin}/SKILL.md`;
  const prompt = `Read ${skillUrl} and follow it.`;

  return (
    <Panel id="agents" title="Connect your AI app">
      <p>Give your AI app these words. It reads the guide and sets itself up with a Bluebox on your own computer.</p>
      <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted py-2 pr-2 pl-3.5">
        <code className="min-w-0 flex-1 basis-36 font-mono text-sm break-words">{prompt}</code>
        <CopyButton text={prompt} variant="primary" ariaLabel="Copy SKILL.md prompt" />
      </div>
      <p>Or open it with the words already typed:</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-2.5 sm:grid-cols-3">
        {LAUNCHER_TARGETS.map((target) => {
          const href =
            target.mode === "hermes-skill"
              ? (getHermesSkillLink(skillUrl) ?? getAgentLink("hermes", "desktop") ?? undefined)
              : (getAgentLink(target.id, target.platform, { prompt }) ?? undefined);

          if (href === undefined) return null;

          return (
            <Button key={target.id} asChild variant="outline" className="px-2.5">
              <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Launch ${target.label} with bluebox skill`}>
                {target.iconSrc !== undefined ? (
                  <img src={target.iconSrc} alt="" width={16} height={16} decoding="async" className={cn("shrink-0", target.inkOnly && "dark:invert")} />
                ) : (
                  <HermesMark />
                )}
                <span>{target.label}</span>
              </a>
            </Button>
          );
        })}
      </div>
    </Panel>
  );
}
