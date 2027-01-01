// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { Numbered } from "./parts.tsx";

const ON_THE_IPHONE = [
  "Open Settings.",
  "Scroll to the end, press Apps, then Phone.",
  "Press “Calls on Other Devices” and switch on “Allow Calls on Other Devices”.",
  "Below it you see the names of your devices. Switch on your Mac.",
] as const;

const ON_THE_MAC = ["Open FaceTime.", "At the top left of your screen press FaceTime, then Settings.", "Tick “Calls from iPhone”."] as const;

const PHONE_TIPS = [
  "Is your iPhone on, and close to this Mac?",
  "Are both on the same Wi-Fi, with the same Apple account?",
  "On the iPhone: Settings, Apps, Phone, Calls on Other Devices. Is your Mac switched on there?",
  "On the Mac: FaceTime, Settings. Is “Calls from iPhone” ticked?",
] as const;

export function PhoneTips() {
  return <Numbered lines={PHONE_TIPS} />;
}

export function IPhoneSteps() {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h4 className="font-semibold">On your iPhone</h4>
        <Numbered lines={ON_THE_IPHONE} />
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="font-semibold">On your Mac</h4>
        <Numbered lines={ON_THE_MAC} />
      </div>
      <p className="text-muted-foreground">On an older iPhone, Phone is right in Settings. Both need the same Apple account and the same Wi-Fi.</p>
    </>
  );
}
