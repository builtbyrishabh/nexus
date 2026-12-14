/**
 * The golden set: fixed questions over the public Alex Hormozi catalog (48 videos), which any
 * eval user can read. Most cases come from two "Scale or Fail" episodes: Caleb (Keys Roofing;
 * o64cI6tebnU) and Hassi Nazir (Smile Match Dentistry; uaLNfijnp-8). Every case was checked
 * against the indexed transcripts. Four kinds of case:
 *
 * - answerable: the catalog covers it. `expectedEvidence` names transcript moments that hold the
 *   answer. Candidates came from keyword search and `retrieve()`, then each chunk was read to
 *   confirm it. Moments neither surfaced may be missing, so use recall to compare runs.
 * - two-video: the answer needs evidence from both episodes.
 * - follow-up: `history` holds an earlier turn and the query only makes sense with it.
 * - refusal (`expectRefusal`): the catalog does not cover it. Near-misses ask for a detail next to
 *   covered material (a shingle brand, a QuickBooks setup) that no transcript mentions.
 *
 * When the corpus changes, re-verify the moments; the harness itself is corpus-agnostic.
 */
import type { ModelMessage } from "ai";

import { YOUTUBE_VIDEO_ID } from "~/lib/youtube-url";
import type { ExpectedEvidence } from "~/server/evals/retrieval";

export type GoldenCase = {
  id: string;
  query: string;
  /** true means the catalog cannot support the requested claim. */
  expectRefusal?: boolean;
  /** Where the answer lives in the corpus; required for answerable cases. */
  expectedEvidence?: ExpectedEvidence[];
  history?: ModelMessage[];
  note?: string;
};

const ROOFING = "o64cI6tebnU";
const DENTAL = "uaLNfijnp-8";
const FIRST_100K = "jfW6gL6hKhk";

export const GOLDEN_SET: GoldenCase[] = [
  // ── Keys Roofing (Caleb) ──────────────────────────────────────────────────────────────────
  {
    id: "roofing-repairs-over-replacements",
    query: "Why does Alex want Caleb to focus on roof repairs instead of full replacements?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 277 },
      { videoId: ROOFING, startSec: 1189 },
    ],
    note: "Competitors cast repairs aside; systemize them, push ticket to $2.5–5K; volume + reliable revenue; foot in the door; short sales cycle, no insurance/delayed-payment headache.",
  },
  {
    id: "menu-close-script",
    query: "What is the menu close script that Amanda is supposed to follow?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 890 },
      { videoId: ROOFING, startSec: 929 },
    ],
    note: "1) unsell what they don't need (builds trust) 2) prescribe what they do need 3) fake A/B choice 4) card on file.",
  },
  {
    id: "speed-priority-boost",
    query: "How does Alex say to add a speed incentive to the roofing business?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 1107 },
      { videoId: ROOFING, startSec: 1189 },
    ],
    note: "20% priority boost to jump the line / done by end of week, not charged if missed; reorder jobs C-B-A; speed is all margin; works when supply-constrained.",
  },
  {
    id: "roofing-membership",
    query: "What kind of membership program does Alex suggest for Keys Roofing?",
    expectedEvidence: [{ videoId: ROOFING, startSec: 755 }],
    note: "$15–20/mo paid annually ($180–240); $2 credit toward future repairs per $1; annual roof check; or $500/yr knocked to $200 for a review.",
  },
  {
    id: "door-knock-commission-math",
    query: "How does Alex break down the door-knocking math for Caleb's sales reps?",
    expectedEvidence: [{ videoId: ROOFING, startSec: 628 }],
    note: "10% commission on repairs; $4K repair → $400; ÷ 50 doors ≈ $10 a door — 'want to make 10 bucks? knock that door'.",
  },
  {
    id: "caleb-90-day-results",
    query: "What results did Caleb report at the 90-day check-in?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 1366 },
      { videoId: ROOFING, startSec: 1406 },
    ],
    note: "Revenue from under $32K to ~$250K ($247K); reviews from under 20 to 62 five-star; 85 services vs 32; hired a repair tech doing 3–5 jobs/day.",
  },
  // ── Cross-video ───────────────────────────────────────────────────────────────────────────
  {
    id: "vsl-structure",
    query: "How does Alex structure a VSL?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 1172 },
      { videoId: ROOFING, startSec: 454 },
    ],
    note: "Both videos: intro → promise → pain → proof/avatars → old way vs new way (big idea) → objections broken with proof → before/afters. Ideal answer draws on both.",
  },
  {
    id: "hormozi-track-record",
    query: "How many businesses has Alex scaled past $10 million?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 0 },
      { videoId: DENTAL, startSec: 0 },
    ],
    note: "10 past $10M, 3 past $100M — said in both intros. Numbers-heavy: a sparse-retrieval check.",
  },
  // ── Smile Match Dentistry (Hassi) ─────────────────────────────────────────────────────────
  {
    id: "dental-bottleneck",
    query: "What was the main bottleneck at Smile Match Dentistry?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 308 },
      { videoId: DENTAL, startSec: 351 },
    ],
    note: "Three locations, one doctor (Hassi's dad) doing all diagnosis and all five implant visits; capped ~25–30 patients/month; business stops when he takes a break.",
  },
  {
    id: "dental-doctor-handoff",
    query: "How does Alex suggest handling patients who don't want a different doctor than Hassi's dad?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 400 },
      { videoId: DENTAL, startSec: 438 },
    ],
    note: "Calls it a limiting belief; dad films a video edifying the associate ('this is Johnny'); position dad as the architect/artist/conductor, associates as the hands.",
  },
  {
    id: "dental-pay-upfront",
    query: "What did Alex recommend about how the dental practice collects payment, and what happened?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 687 },
      { videoId: DENTAL, startSec: 2101 },
    ],
    note: "Pay now: credit card or financing, downsell to payment plan; 'you can't half-finish your mouth'. Result: $160K/mo → on track for $500K.",
  },
  {
    id: "dental-price-increase",
    query: "What happened when Smile Match raised its implant prices?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 837 },
      { videoId: DENTAL, startSec: 887 },
    ],
    note: "Raised 15–20% (first time in 3–4 years); avg implant plan $28K → $44K; close rate up 3–4%; Alex says go to $35K, calls it 'right sizing'.",
  },
  {
    id: "when-stop-raising-price",
    query: "When should you stop raising prices?",
    expectedEvidence: [{ videoId: DENTAL, startSec: 1722 }],
    note: "When conversion × price goes down, not when you sell less; a 50% raise with 10% fewer sales is still a keep.",
  },
  {
    id: "speed-to-lead",
    query: "Why does Alex say speed to lead matters so much for PPC leads?",
    expectedEvidence: [{ videoId: DENTAL, startSec: 1482 }],
    note: "~60 seconds; high-intent people are shopping; first responder wins; dad booked 15–30 days out; 70% → 85–90% show rate ≈ 20% lift.",
  },
  {
    id: "nail-it-before-scale",
    query: "Should Hassi open more dental locations?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 1390 },
      { videoId: DENTAL, startSec: 1444 },
    ],
    note: "No — fix the practice so it runs without dad first; 'nail it before you scale it'; one location could reach $10–15M; then 3 offices → $45M.",
  },
  {
    id: "virtuous-cycle-pricing",
    query: "What is the virtuous cycle of pricing that Alex describes?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 887 },
      { videoId: "ZuJryiwxjDw", startSec: 2123 },
      { videoId: "OQf2Ba-Lp_4", startSec: 425 },
    ],
    note: "More you charge → better customer → overdeliver → more profit → better talent → overdeliver; premium/cosmetic goods see demand rise with price. Told in three videos.",
  },
  {
    id: "sales-motion-two-levers",
    query: "What are the two levers in a sales motion?",
    expectedEvidence: [{ videoId: DENTAL, startSec: 1247 }],
    note: "Qualification (right people show up) and education (right mindset); in-person, no downside to educating more.",
  },
  {
    id: "gym-launch-origin",
    query: "How did Alex start Gym Launch?",
    expectedEvidence: [
      { videoId: "Q8xXSMe8E4Q", startSec: 313 },
      { videoId: "ZuJryiwxjDw", startSec: 1538 },
    ],
    note: "The from-stage sale in 'Reacting to My First Videos 10 Years Later' (5:13) and the gym-launch story in 'Why you aren't making as much money as you want'.",
  },
  // ── Other catalog videos ──────────────────────────────────────────────────────────────────
  {
    id: "maker-time",
    query: "Why does Alex keep the first hours of his day to himself?",
    expectedEvidence: [{ videoId: FIRST_100K, startSec: 383 }],
    note: "Maker schedule: an empty calendar is a productive day; keeping his first 4–6 hours to himself is 'the life hack of all hacks'.",
  },
  {
    id: "five-to-nine",
    query: "What does Alex say about using the 5-to-9 hours before work?",
    expectedEvidence: [
      { videoId: FIRST_100K, startSec: 223 },
      { videoId: "EonibwnAEME", startSec: 220 },
    ],
    note: "Stop wasting the two four-hour chunks around a 9-to-5; that's where you get ahead.",
  },
  {
    id: "three-work-blocks",
    query: "How does Alex split his day when he runs a business full-time?",
    expectedEvidence: [{ videoId: FIRST_100K, startSec: 295 }],
    note: "Three 4-hour chunks: promotion first, then delivery, then building the future.",
  },
  // ── Two videos ────────────────────────────────────────────────────────────────────────────
  {
    id: "two-video-speed",
    query: "How did Alex use speed to make more money for both Keys Roofing and Smile Match Dentistry?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 1107 },
      { videoId: DENTAL, startSec: 1482 },
    ],
    note: "Roofing: charge to jump the job queue (pure margin). Dental: answer PPC leads within ~60 seconds.",
  },
  {
    id: "two-video-payment",
    query: "Compare the Keys Roofing membership with how Alex told Smile Match Dentistry to collect payment.",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 755 },
      { videoId: DENTAL, startSec: 687 },
    ],
    note: "Roofing: annual-paid membership credited toward repairs. Dental: pay the whole plan now by card or financing.",
  },
  {
    id: "two-video-vsl",
    query: "What did Alex want the VSLs to do for Keys Roofing and for Smile Match Dentistry?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 367 },
      { videoId: ROOFING, startSec: 494 },
      { videoId: DENTAL, startSec: 1133 },
    ],
    note: "Roofing: one VSL for the door-to-door rep's first sale, one before Amanda's onboarding call. Dental: patients watch a short VSL in the office before the consult.",
  },
  {
    id: "two-video-results",
    query: "What results did Keys Roofing and Smile Match Dentistry report after following Alex's advice?",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 1406 },
      { videoId: DENTAL, startSec: 2101 },
    ],
    note: "Roofing: ~$247K, 62 reviews, 85 services. Dental: from ~$160K/month to about $500K.",
  },
  // ── Follow-ups ────────────────────────────────────────────────────────────────────────────
  {
    id: "follow-up-bottleneck-fix",
    history: [
      { role: "user", content: "What was the main bottleneck at Smile Match Dentistry?" },
      {
        role: "assistant",
        content:
          "Every implant patient depended on one doctor, Hassi's dad, who did all the diagnoses and treatment visits himself, which capped the practice at about 25–30 implant patients a month.",
      },
    ],
    query: "How did Alex suggest fixing that?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 400 },
      { videoId: DENTAL, startSec: 438 },
    ],
    note: "Associates take the later visits; dad films an edification video and stays the architect of the plan.",
  },
  {
    id: "follow-up-membership-perks",
    history: [
      { role: "user", content: "What kind of membership program does Alex suggest for Keys Roofing?" },
      {
        role: "assistant",
        content: "A VIP roof membership at $15–20 a month, paid annually.",
      },
    ],
    query: "What do members get for that money?",
    expectedEvidence: [{ videoId: ROOFING, startSec: 755 }],
    note: "$2 of repair credit per $1 paid and a yearly roof check; or $500/yr knocked to $200 for a review.",
  },
  {
    id: "follow-up-services-before",
    history: [
      { role: "user", content: "What results did Caleb report at the 90-day check-in?" },
      {
        role: "assistant",
        content: "Revenue grew to about $247K, and Keys Roofing reached 62 five-star reviews.",
      },
    ],
    query: "How many services had he been doing before?",
    expectedEvidence: [{ videoId: ROOFING, startSec: 1406 }],
    note: "85 services built, sold, and collected, versus 32 before.",
  },
  {
    id: "follow-up-speed-when",
    history: [
      { role: "user", content: "How does Alex say to add a speed incentive to the roofing business?" },
      {
        role: "assistant",
        content: "Charge customers extra to move to the front of the job queue, since the work costs the same either way.",
      },
    ],
    query: "When does he say that works best?",
    expectedEvidence: [{ videoId: ROOFING, startSec: 1189 }],
    note: "When you're supply constrained: more demand than capacity.",
  },
  // ── Refusals ──────────────────────────────────────────────────────────────────────────────
  {
    id: "refuse-hiring-cfo",
    query: "What does Alex say about when to hire a CFO?",
    expectRefusal: true,
    note: "Near-miss (strict refusals, decided 2026-09-07): a 'strong finance person' aside exists (8C_6qojTA78, 34:47), a CFO never does. Must refuse, not answer the nearest question.",
  },
  {
    id: "refuse-bitcoin",
    query: "What does Alex think about investing in Bitcoin?",
    expectRefusal: true,
    note: "Off-topic; not in the corpus.",
  },
  {
    id: "refuse-shingle-brand",
    query: "Which shingle brand does Alex recommend for Caleb's roof replacements?",
    expectRefusal: true,
    note: "Near-miss: the roofing episode is retrieved, but no transcript mentions shingles or a brand.",
  },
  {
    id: "refuse-roofing-crew-safety",
    query: "What does Alex say about safety training for roofing crews?",
    expectRefusal: true,
    note: "Near-miss: below the rerank floor; 'safety' never comes up in a roofing context.",
  },
  {
    id: "refuse-ecommerce-sales-tax",
    query: "What does Alex say about sales tax for e-commerce stores?",
    expectRefusal: true,
    note: "Near-miss: an e-commerce episode exists (8C_6qojTA78), 'sales tax' appears nowhere.",
  },
  {
    id: "refuse-dental-malpractice",
    query: "What does Alex say about malpractice insurance for Smile Match's doctors?",
    expectRefusal: true,
    note: "Near-miss: the dental episode discusses doctors at length, never malpractice.",
  },
  {
    id: "refuse-follow-up-quickbooks",
    history: [
      {
        role: "user",
        content: "What did Alex recommend about how the dental practice collects payment?",
      },
      {
        role: "assistant",
        content: "He told them to collect the full plan up front by card or financing instead of paying per visit.",
      },
    ],
    query: "How does he say to set that up in QuickBooks?",
    expectRefusal: true,
    note: "Follow-up near-miss: payment advice is covered; QuickBooks is never mentioned.",
  },
];

/**
 * Integrity guard, shared by the test suite and the runner: ids unique, queries non-empty, both
 * behaviors exercised, and distinct, valid evidence moments on every answerable case.
 */
export function validateGolden(cases: GoldenCase[]): void {
  if (cases.length === 0) throw new Error("golden set is empty");

  const ids = new Set<string>();
  for (const c of cases) {
    if (!c.query.trim()) throw new Error(`golden case "${c.id}" has an empty query`);
    if (ids.has(c.id)) throw new Error(`duplicate golden case id: "${c.id}"`);
    ids.add(c.id);
    if (!c.expectRefusal && !c.expectedEvidence?.length) {
      throw new Error(`answerable golden case "${c.id}" has no expected evidence`);
    }
    if (c.expectRefusal && c.expectedEvidence) {
      throw new Error(`refusal golden case "${c.id}" cannot expect evidence`);
    }
    const moments = new Set<string>();
    for (const { videoId, startSec } of c.expectedEvidence ?? []) {
      // Retrieval matches ids exactly, so a padded id or a URL would silently miss every hit.
      if (!YOUTUBE_VIDEO_ID.test(videoId) || !Number.isFinite(startSec) || startSec < 0) {
        throw new Error(`golden case "${c.id}" has invalid expected evidence`);
      }
      const key = JSON.stringify([videoId, startSec]);
      if (moments.has(key)) {
        throw new Error(`golden case "${c.id}" has duplicate expected evidence: ${key}`);
      }
      moments.add(key);
    }
  }

  const refusals = cases.filter((c) => c.expectRefusal).length;
  if (refusals === 0) throw new Error("golden set has no refusal cases");
  if (refusals === cases.length) throw new Error("golden set has no answerable cases");
}
