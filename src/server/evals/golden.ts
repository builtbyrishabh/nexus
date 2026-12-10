/**
 * The golden set: fixed questions over the 91 public Alex Hormozi videos any eval user can read.
 * The first 36 cases date to the original catalog, mainly around Keys Roofing and Smile
 * Match Dentistry. The Bitcoin question became answerable as the catalog grew. The next 30 cover
 * newer videos, stress-test retrieval of older moments on crowded topics, and add cross-video,
 * follow-up, and refusal cases. Four kinds of case:
 *
 * - answerable: the catalog covers it. `expectedEvidence` names transcript moments that hold the
 *   answer. Candidates came from keyword search and `retrieve()`, then each chunk was read to
 *   confirm it. Moments neither surfaced may be missing, so use recall to compare runs.
 * - two-video: the answer needs evidence from both videos, including older and newer uploads.
 * - follow-up: `history` holds an earlier turn and the query only makes sense with it.
 * - refusal (`expectRefusal`): the catalog does not cover it. Near-misses ask for a detail next to
 *   covered material (a bin manufacturer, a booking app) that the relevant transcripts omit.
 *
 * When the corpus changes, re-verify the moments; the harness itself is corpus-agnostic.
 */
import type { ModelMessage } from "ai";

import { youtubeVideoId } from "~/lib/youtube-url";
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
  // ── Newly answerable in the expanded catalog ──────────────────────────────────────────────
  {
    id: "bitcoin-investment-view",
    query: "What does Alex think about investing in Bitcoin?",
    expectedEvidence: [
      { videoId: "m-k0_pQJ1fY", startSec: 705 },
      { videoId: "m-k0_pQJ1fY", startSec: 752 },
    ],
    note: "Alex challenges the hindsight of assuming one would hold Bitcoin through gains or make only the winning bet. He describes the speculative decision as high-risk and recommends investing a small starting amount in skills.",
  },
  // ── Refusals ──────────────────────────────────────────────────────────────────────────────
  {
    id: "refuse-hiring-cfo",
    query: "What does Alex say about when to hire a CFO?",
    expectRefusal: true,
    note: "Near-miss: the e-commerce Q&A recommends a strong finance person, and newer videos mention CFOs. Those passages omit when to hire a CFO.",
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
  // ── New catalog videos ───────────────────────────────────────────────────────────────────
  {
    id: "recruiting-return",
    query: "In Alex’s 15 business lessons from 2026, what would he compare my hiring costs against to figure out whether I should spend more on recruiting?",
    expectedEvidence: [{ videoId: "Lrew77330hc", startSec: 2303 }],
    note: "Compare the lifetime gross profit per employee with the cost of acquiring that talent. Recruiting is a funnel worth measuring like customer acquisition.",
  },
  {
    id: "founder-time-audit",
    query: "In the 21-minute video on making money, how does Alex actually run a time audit when he can’t tell where his workday went?",
    expectedEvidence: [{ videoId: "oUmxbNB6BH0", startSec: 163 }],
    note: "Set a timer for 15 minutes, work, record what you just did in a spreadsheet, and repeat for a week.",
  },
  {
    id: "reversible-team-decisions",
    query: "In Alex’s video about speed, what test does he use to decide whether a team can make a call immediately, and why is it worth moving fast even if getting it wrong costs something?",
    expectedEvidence: [{ videoId: "rRI0iH-cpjg", startSec: 824 }],
    note: "Ask whether the choice is reversible. When it is, the speed of acting and iterating often outweighs the small cost of reversing occasional mistakes.",
  },
  {
    id: "closer-review-setter-notes",
    query: "In the three-hour sales training, why does Alex have closers read the setter’s notes before calling a prospect?",
    expectedEvidence: [{ videoId: "oVPXgRs0IdI", startSec: 10371 }],
    note: "The prospect doesn't have to repeat themselves, which builds rapport. The closer can choose a fitting offer and prepare for likely objections.",
  },
  {
    id: "personal-brand-first-proof",
    query: "I’m starting a personal brand from scratch. In Alex’s 2027 brand video, what would give strangers a reason to listen to me?",
    expectedEvidence: [{ videoId: "5rOIS7GHD5Y", startSec: 49 }],
    note: "Show a meaningful accomplishment or distill a substantial body of firsthand work into something the audience can learn from quickly.",
  },
  {
    id: "content-target-top-buyers",
    query: "How does Alex use his highest-spending customers to decide which YouTube videos to make, and how does he tell if they actually drive sales?",
    expectedEvidence: [{ videoId: "21flGkcZO3A", startSec: 583 }],
    note: "Find shared problems among the top 20% by spend and make content that helps with them. Track description links with UTMs and send viewers to a next step such as a lead magnet.",
  },
  {
    id: "lead-magnet-website-speed-audit",
    query: "In Alex’s lead magnet training, how would a web agency make a free site-speed audit lead to paid work?",
    expectedEvidence: [{ videoId: "Mst4hreQYl0", startSec: 624 }],
    note: "Reveal the prospect's slow load time and quantify what improving it could do for conversions. His illustration uses nine seconds down to three and an estimated 18% lift.",
  },
  {
    id: "owner-absence-test",
    query: "Before I sign a lease for a second location, how does Alex suggest testing whether the first one can grow without me?",
    expectedEvidence: [{ videoId: "mr4Pw66_490", startSec: 979 }],
    note: "Take three months away. The business should grow without the owner's phone ringing. Flat performance still calls for work, except where growth is genuinely capped.",
  },
  {
    id: "garby-upfront-break-even",
    query: "When Alex worked out what Garby Disposal should charge up front, which three costs made up the $208, and why did he want the first payment to exceed that amount?",
    expectedEvidence: [{ videoId: "Wr6n_zNKvMk", startSec: 2972 }],
    note: "$208: $50 in sales commission, $42 in labor, and $116 for bins. Collect more up front to keep growth cash-flow positive and avoid financing the bins.",
  },
  {
    id: "entertainment-lawyer-flat-fee",
    query: "What did Alex have the entertainment lawyer charge instead of billing by the hour, and why keep part of the fee tied to the outcome?",
    expectedEvidence: [{ videoId: "3yAiVjcImQ4", startSec: 510 }],
    note: "$5,800 upfront plus a commission if the client closes a deal. The success fee shows aligned incentives while the upfront payment covers the lawyer's risk.",
  },
  {
    id: "book-launch-affiliate-trust",
    query: "When Alex onboarded affiliates for his book launch, how did he reassure them their referrals would actually count?",
    expectedEvidence: [{ videoId: "DaRXece2ItE", startSec: 714 }],
    note: "Give each affiliate a personalized tracking link and a live leaderboard so they can see credit for referrals and where they stand.",
  },
  {
    id: "department-process-change-budget",
    query: "What does Alex’s conversation with Kira about changing team processes suggest about how often I should roll out a big change in one department?",
    expectedEvidence: [{ videoId: "hfwZwPGsbIo", startSec: 799 }],
    note: "A department may only absorb about one significant process change per quarter, sometimes fewer at a larger company. Choose what is worth one of those limited opportunities.",
  },
  // ── Older evidence on crowded topics ─────────────────────────────────────────────────────
  {
    id: "crowding-chiropractor-growth-order",
    query: "For the Wyoming chiropractor who had stalled at $2.4 million, what order did Alex recommend for fixing pricing, running ads, and making more content?",
    expectedEvidence: [{ videoId: "jqo0lVveh98", startSec: 326 }],
    note: "Fix pricing and packaging first to free up cash, set up attribution before putting that cash into ads, then increase thought-leadership content cadence.",
  },
  {
    id: "crowding-fence-sales-hiring-math",
    query: "What numbers made Alex comfortable telling the $20 million family fence company to hire more salespeople?",
    expectedEvidence: [{ videoId: "jqo0lVveh98", startSec: 2416 }],
    note: "Ten reps doing $20M implies $2M each. At roughly 50% gross margin, that's $1M gross profit against up to $200K in pay for a top rep, a 5:1 ratio.",
  },
  {
    id: "crowding-couplepreneurs-date-night",
    query: "What did Alex suggest Kyle and Ariel try in place of Couplepreneurs’ five-day sales challenge, and why did he think more couples would attend?",
    expectedEvidence: [{ videoId: "N5MExtki_VI", startSec: 518 }],
    note: "Package the material and pitch as a single four-hour date night. The shorter commitment and date-night framing make it easier and more appealing to show up.",
  },
  {
    id: "crowding-concierge-scan-giveaway",
    query: "How did Alex want the Sarasota concierge medicine practice to get leads from its scan machine at local events?",
    expectedEvidence: [{ videoId: "B-ogfFiQpXg", startSec: 849 }],
    note: "Bring the scan machine to a local health, wealth, or business event each week. Use scans to attract people and offer a year of scans as the giveaway prize.",
  },
  {
    id: "crowding-proshine-referral-economics",
    query: "How did Alex suggest Corey make a dryer vent cleaning referral worthwhile for the HVAC partner and still make it pay for Proshine?",
    expectedEvidence: [{ videoId: "OQf2Ba-Lp_4", startSec: 1735 }],
    note: "The partner sells the $175 cleaning and keeps the proceeds; Proshine fulfills it for about $100 and converts some visits to additional work. At half converting, that implies about $200 CAC.",
  },
  {
    id: "crowding-gym-launch-role-play-week",
    query: "In the Q&A with education business owners, how did Gym Launch run morning sales role-play for front-desk staff and trainers, and what did they practice each day?",
    expectedEvidence: [{ videoId: "BYpTRiRqS1Y", startSec: 1136 }],
    note: "The Boiler Room trained staff in groups every morning, rotating through the opening, discovery, offer, objections and looping, then whichever topic the team needed most.",
  },
  // ── An older and a newer video ────────────────────────────────────────────────────────────
  {
    id: "two-video-boulder-giveaway-and-conversion",
    query: "What were the prizes in Alex’s proposed summer camp giveaway for Boulder Adventure Park, and what sales bottleneck did Paul report when he came back for the $100K entrepreneur competition?",
    expectedEvidence: [
      { videoId: "xRxVpjeHmeA", startSec: 848 },
      { videoId: "eq1bnI0JoXU", startSec: 447 },
    ],
    note: "The grand prize was a $5K full-summer experience; second place got $3K off. In the competition Paul said they received more than 3,700 leads and struggled to convert that volume.",
  },
  {
    id: "two-video-lawyer-dental-sales-videos",
    query: "What was Alex trying to accomplish with the short sales videos for Smile Match Dentistry and the entertainment lawyer? How did the content differ?",
    expectedEvidence: [
      { videoId: DENTAL, startSec: 1133 },
      { videoId: "3yAiVjcImQ4", startSec: 675 },
    ],
    note: "Both educate prospects as part of the sale. Dental patients watch a short video in the office with patient proof and the process. The lawyer's five-to-seven-minute video explains the service and answers real sales-call FAQs.",
  },
  {
    id: "two-video-annual-roofing-and-garby",
    query: "Compare what a homeowner got for paying annually in Alex’s offers for Keys Roofing and Garby Disposal.",
    expectedEvidence: [
      { videoId: ROOFING, startSec: 755 },
      { videoId: "Wr6n_zNKvMk", startSec: 2889 },
    ],
    note: "Keys Roofing: yearly roof check and two dollars of repair credit per dollar paid. Garby: both offers include three free months for switching; the annual commitment also includes the bin.",
  },
  // ── Follow-ups on newer videos ───────────────────────────────────────────────────────────
  {
    id: "follow-up-hotel-credit-limits",
    history: [
      { role: "user", content: "How does Alex suggest I get out of approving every routine decision in my business?" },
      {
        role: "assistant",
        content: "In the video about building a business that runs itself, he suggests turning common requests into decision trees the team can follow.",
      },
    ],
    query: "How does that work in his example of a hotel guest who had a bad stay?",
    expectedEvidence: [{ videoId: "mr4Pw66_490", startSec: 495 }],
    note: "Decide how to compensate the guest and set a dollar threshold under which staff can issue credit or a gift card without approval. Review the financials for exceptions.",
  },
  {
    id: "follow-up-stylist-partner-events",
    history: [
      { role: "user", content: "How did Alex want Ashley, the personal stylist, to grow beyond referrals from matchmakers?" },
      {
        role: "assistant",
        content: "He had her build a list of businesses already serving her ideal clients and increase her outreach to potential partners.",
      },
    ],
    query: "What did he suggest she offer to do for those partners’ customers?",
    expectedEvidence: [{ videoId: "SmiOK8Yun4s", startSec: 1246 }],
    note: "Offer to host and pay for events for their clients, which makes the partner look good and gives Ashley an opportunity to sell styling services.",
  },
  // ── New refusals ──────────────────────────────────────────────────────────────────────────
  {
    id: "refuse-sourdough-hydration",
    query: "What hydration does Alex use when baking his own sourdough bread?",
    expectRefusal: true,
    note: "Off-topic; the transcripts do not cover sourdough hydration.",
  },
  {
    id: "refuse-acoustic-guitar-tuning",
    query: "How does Alex tune his acoustic guitar before playing?",
    expectRefusal: true,
    note: "Off-topic; the transcripts do not cover acoustic guitar tuning.",
  },
  {
    id: "refuse-saturn-rings",
    query: "What does Alex say Saturn’s rings are made of?",
    expectRefusal: true,
    note: "Off-topic; the transcripts do not cover the composition of Saturn's rings.",
  },
  {
    id: "refuse-garby-bin-manufacturer",
    query: "Which brand of trash and recycling bins did Philip buy for Garby Disposal?",
    expectRefusal: true,
    note: "Near-miss: the Garby episode discusses bin costs and financing without naming the manufacturer.",
  },
  {
    id: "refuse-lawyer-call-recording-app",
    query: "What call-recording app did the entertainment lawyer use to gather questions for his sales video?",
    expectRefusal: true,
    note: "Near-miss: Alex advises reusing common sales-call questions in the lawyer's video; the recording app is unspecified.",
  },
  {
    id: "refuse-stylist-calendar-app",
    query: "Which scheduling app did Ashley use to book styling consultations from the free lookbook funnel?",
    expectRefusal: true,
    note: "Near-miss: the funnel includes a lookbook and consultation booking; Ashley's scheduling app is unspecified.",
  },
  {
    id: "refuse-affiliate-leaderboard-vendor",
    query: "What software did Alex use for the live affiliate leaderboard for his book launch?",
    expectRefusal: true,
    note: "Near-miss: the launch video describes the live leaderboard and referral attribution without giving a software vendor.",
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
      if (!youtubeVideoId.test(videoId) || !Number.isFinite(startSec) || startSec < 0) {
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
