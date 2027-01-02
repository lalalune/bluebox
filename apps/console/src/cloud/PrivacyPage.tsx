// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"; spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { Draft } from "./Draft.tsx";

const KEPT: readonly { readonly what: string; readonly why: string }[] = [
  {
    what: "The number of your copied voice, its name and when you made it",
    why: "The copy itself is at Cartesia, a voice company. We need the number to let it speak, and to have it deleted.",
  },
  {
    what: "The sentence you read out loud, when you read it and that you agreed",
    why: "To show that you copied your own voice and wanted it. We keep this note after the voice is deleted. [How long: to be filled in by a lawyer.]",
  },
  { what: "Your email address", why: "To send sign-in codes and to know which account is yours." },
  {
    what: "The calls Bluebox places for you from its own number: the number called, what you asked for, what was said as text, the report, and a recording of the sound",
    why: "So you can read and hear what happened. Every such call says at the start that it is recorded. Only you can play a recording. They are removed when you delete your account.",
  },
  {
    what: "The day on which you said that you are 18 or older and agree to the terms and to this page, and the version of the words",
    why: "To show that you agreed, and to ask you again when the words change.",
  },
  {
    what: "Your email address, if you got in line or were invited",
    why: "To write you one mail when it is your turn. We keep it until you open your account, until you take it away with the link in the mail, or for one year.",
  },
  {
    what: "A keyed fingerprint of a phone number that must never be called again, and the day",
    why: "So that nobody's Bluebox calls it. We keep no number, and not who had called it.",
  },
  {
    what: "Fingerprints (hashes) of sign-in codes, sessions and keys",
    why: "To check them. We cannot turn a fingerprint back into the key.",
  },
  {
    what: "Fingerprints (hashes) of your internet address and email, for up to two days",
    why: "To stop people from guessing codes.",
  },
  {
    what: "A fingerprint (hash) of your email after you delete an account that ever paid or was on hold, for 180 days",
    why: "So that a hold or a debt does not go away with the account. If there is one, we keep it until that is settled.",
  },
  {
    what: "Two keyed fingerprints for the free call: one of your email address, one of a number that Bluebox made up by chance on your Mac",
    why: "So that each person and each Mac gets one free call. We keep them as long as you have an account, and 180 days after you deleted it. The number itself never leaves your Mac.",
  },
  { what: "Your passkeys' public halves", why: "To check your sign-in. The private half never leaves your device." },
  { what: "Names you give to projects, keys, links and passkeys", why: "So you can tell them apart." },
  { what: "Agents you approved, and how much a link was used this month", why: "To let them in, and to pause at the limit." },
  {
    what: "Payments and charges",
    why: "What was paid, what was used and when, counted in letters, seconds and tokens (pieces of words). Never the words themselves.",
  },
  {
    what: "A copy of this list for each day, for 30 days",
    why: "To bring it back when our database breaks. What you delete is out of the last copy after 30 days. Recordings are not in it.",
  },
];

export default function PrivacyPage() {
  return (
    <Draft title="What we keep about you">
      <h2>The Bluebox program on your own computer</h2>
      <p>
        It keeps your settings, your saved numbers, your key and the written words of your calls on your computer. It calls us only when you gave it your key or
        linked it. In a call with your key, the sound of both sides and the words pass through us and the companies named below, so that Bluebox can hear, answer
        and speak. Bluebox makes no sound recording of a call.
      </p>

      <h2>What the hosted service keeps</h2>
      <ul>
        {KEPT.map(({ what, why }) => (
          <li key={what}>
            <strong>{what}.</strong> {why}
          </li>
        ))}
      </ul>

      <h2>How long we keep your voice</h2>
      <ul>
        <li>Until you delete it on the page My voice, or delete your account. It stops working at once. Then we have the copy deleted at Cartesia.</li>
        <li>Without a plan: 7 days after you made it.</li>
        <li>With a plan: until 30 days after the time you paid for ends.</li>
      </ul>
      <p>
        A voice can tell who you are. In some places the law calls this biometric data. [Consent, and your rights under that law: to be written by a lawyer.]
      </p>

      <h2>What we do not keep</h2>
      <p>
        We do not store your recording, the text you type, the sound made from it, or what is said in a call from your own phone. A call that Bluebox
        places from its own number is different: see the list above. If you try your voice without an account, the copy and what you said are deleted when the
        trial ends. We do not store what an agent says to your Bluebox
        over a link. They pass through us. When you copy your voice we compare how the parts of your recording sound, and keep nothing of that. Before each call your
        Bluebox asks us if this number must never be called. We answer and do not write the number down. [What the companies below keep, and for how long: to be filled in from the contracts.]
      </p>
      <p>
        We do not use your voice to train a model. We do not sell data. The pages have no ads and no trackers. [That the companies below do not train on your voice
        or your words: to be confirmed in the contracts.]
      </p>

      <h2>Marks in the sound</h2>
      <p>Sound files say inside that they were made by AI. So a program can tell that nobody said this.</p>

      <h2>Who else handles data for us</h2>
      <ul>
        <li>
          <strong>Cloudflare</strong> runs the website, stores the list above, sends the sign-in emails, and turns sound into words when we check that you read the
          sentence. In a call it does that only when Cartesia cannot.
        </li>
        <li>
          <strong>Cartesia</strong> makes the copy of your voice from your recording, keeps the copy, and speaks with it. In a call it also turns what the other side
          says into words. It gets your recording, the text that is to be spoken, and the sound of the other side.
        </li>
        <li>
          <strong>Cerebras or Cloudflare</strong> writes the answers in a call. It gets what you want from the call and the words said so far.
        </li>
        <li>
          <strong>Twilio</strong> carries the calls that Bluebox places from its own number. It sees the number called, carries the sound of the call and keeps
          its recording until you delete your account.
        </li>
        <li>
          <strong>Anthropic</strong> reads what you asked for and what was said in such a call, to choose what Bluebox says next.
        </li>
        <li>
          <strong>Stripe</strong> takes payments. It keeps your card, your invoices and the address you give it. We never see your card number.
        </li>
      </ul>

      <h2>Taking it away</h2>
      <p>
        You can remove any voice, key, link, agent or passkey yourself, and delete the account on your account page. We keep records of payments for as long
        as the law asks. [How long: to be filled in by a lawyer.]
      </p>

      <h2>Cookies, and what your browser keeps</h2>
      <p>One cookie, while you are signed in. It only keeps you signed in.</p>
      <p>
        Your browser also keeps three small things for itself: which voices you listened to, the text you are typing, and your email address while you wait for a
        code. The text and the address are gone when you close the tab, and all three when you sign out.
      </p>
    </Draft>
  );
}
