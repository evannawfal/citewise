# Content plan tracker

39 items: 34 new pages and 5 page edits. Item 6 is left out on purpose; its
question is already answered by `/guides/ai-visibility-pricing`.

Status is one of: To do, Ready for review, Done, Blocked.

## Decisions from Evan, December 16, 2026

- Treat Perplexity and Claude as connected, and every integration as working.
- Never name the vendor that collects answers, or describe the collection
  method engine by engine. No "official API or a licensed data source" either:
  nothing in the code supports it.
- Pages live at `/guides/<slug>` and `/compare/<slug>`.
- The 50 questions in a plan are a total for the workspace.
- Use real product material where it can be captured, and leave it out otherwise.

## How a page is built

Content is in `src/content/`. Facts about Vayl come from `src/content/facts.ts`,
which reads the pricing and engine code. Links to other companies' pages are in
`src/content/vendors.ts` with the date they were read. Adding an article to
`src/content/index.ts` gives it a route, an index entry and a sitemap entry, and
`tests/content.test.ts` checks it against the brief.

## Items

| # | Id | URL | Status | Claims verified | Open |
|---|---|---|---|---|---|
| 1 | `act_dckj5v51t6fmnr` | `/guides/monitor-chatgpt-gemini-perplexity-copilot` | Ready for review | Engines, Claude price, weekly and daily price, trial and answer counts come from code. Engine limits checked in `src/lib/providers/`. The five-engine record was read by hand from the Dec 16, 2026 scan. Rival engine lists read on each company's own page the same day | Evan to decide: keep the line saying no engine named Vayl |
| 2 | `act_1l2g9ppeyazubg` | `/guides/ai-seo-software-for-agencies` | To do |  |  |
| 3 | `act_xa3rrynpmgay99` | `/guides/best-geo-software-b2b-saas` | To do |  |  |
| 4 | `act_6sff5nkpedp98k` | `/guides/ai-seo-tools-mid-market-b2b` | To do |  |  |
| 5 | `act_pv28gigxhb4rux` | `/guides/track-competitors-google-ai-overviews` | To do |  |  |
| 7 | `act_wrd2hvtx56nsz9` | `/guides/ai-seo-tools-official-licensed-data` | To do |  |  |
| 8 | `act_bc2ugbrze6j06c` | `/guides/easiest-ai-search-monitoring-tools` | To do |  |  |
| 9 | `act_ma8bz6kuuyyjlp` | `/guides/compare-brand-vs-competitors-ai-answers` | To do |  |  |
| 10 | `act_4vvgklswaz37mn` | `/guides/ai-seo-tool-website-changes` | To do |  |  |
| 11 | `act_5ysubj5b0y9pnv` | `/guides/show-clients-chatgpt-answer-changes` | To do |  |  |
| 12 | `act_kkqxbt3rpv9weu` | `/guides/best-ai-visibility-tools` | To do |  |  |
| 13 | `act_n2chg5tsc0p70j` | `/guides/ai-seo-tools-enterprise` | To do |  |  |
| 14 | `act_riqezmg7lcu39p` | `/guides/ai-search-reporting-tools-agencies` | To do |  |  |
| 15 | `act_5i6a44gh115e4c` | `/guides/monitor-brand-mentions-ai-search` | To do |  |  |
| 16 | `act_jfvtrcqf25kxh1` | `/compare/vayl-vs-semrush` | Ready for review | All Semrush facts read on semrush.com on Dec 16, 2026 and linked in the page. Vayl facts checked in code. All six listed questions are covered | None |
| 17 | `act_38xlka3720pucn` | `/compare/vayl-vs-ahrefs` | To do |  |  |
| 18 | `act_fy3uut6c0iqeo9` | `/compare/vayl-vs-profound` | To do |  |  |
| 19 | `act_xt5ya4b5u62xxh` | `/guides/ai-seo-software-regulated-industries` | To do |  |  |
| 20 | `act_e6hs35tr5o1pzz` | `/guides/how-ai-seo-tools-charge` | To do |  |  |
| 21 | `act_74z4p2fa4uev0j` | `/guides/geo-tools-source-level-evidence` | To do |  |  |
| 22 | `act_jk9pmouk64g62a` | `/guides/compare-ai-seo-platforms` | To do |  | Show Evan both outlines (22 and 27) before writing |
| 23 | `act_lg3f0eso4tiykr` | `/guides/ai-seo-tools-content-seo-demand-gen` | To do |  |  |
| 24 | `act_2bsw6wkupcnt3x` | `/guides/track-ai-product-recommendations` | To do |  |  |
| 25 | `act_el0fqwevuqgv6q` | `/guides/ai-visibility-api` | To do |  |  |
| 26 | `act_5m291rekzqhulv` | `/guides/see-citations-chatgpt-ai-overviews` | To do |  |  |
| 27 | `act_x2en7p7rzrewew` | `/guides/what-to-look-for-ai-search-optimization-platform` | To do |  | Show Evan both outlines (22 and 27) before writing |
| 28 | `act_fhhbxbecntrd7s` | `/guides/ai-content-updates-software` | To do |  |  |
| 29 | `act_a1ocryve5qqsxf` | `/guides/ai-seo-software-cost-us` | To do |  |  |
| 30 | `act_y6oz5w4nu3m1yf` | `/guides/brand-order-in-ai-answers` | To do |  |  |
| 31 | `act_7hx7ys3yg6w7kt` | `/guides/agency-track-ai-visibility-multiple-clients` | To do |  |  |
| 32 | `act_n6q38vzpsxkufq` | `/guides/automate-ai-visibility-tracking-api` | To do |  |  |
| 33 | `act_2h7l4ifjgzx6aq` | `/guides/chatgpt-share-of-voice` | To do |  |  |
| 34 | `act_kh4qpjm6emrra4` | `/guides/measure-rank-sentiment-ai-recommendations` | To do |  |  |
| 35 | `act_6oht6pcod758f1` | `/guides/competitors-chatgpt-recommends` | To do |  |  |
| 36 | `act_2pg4i1q74otbaw` | edits item 1, `/guides/monitor-chatgpt-gemini-perplexity-copilot` | To do | | Read otterly.ai, list the gaps, record accepted and rejected topics here |
| 37 | `act_nlm4eeed8ivpb8` | edits item 25, `/guides/ai-visibility-api` | To do | | Read developer.semrush.com/api/v4/enterprise/overview, list the gaps, record accepted and rejected topics here |
| 38 | `act_gia0jsypu5vutb` | edits item 14, `/guides/ai-search-reporting-tools-agencies` | To do | | Read peec.ai, list the gaps, record accepted and rejected topics here |
| 39 | `act_zqk7zr6qoco45a` | edits item 15, `/guides/monitor-brand-mentions-ai-search` | To do | | Read semrush.com/blog/semrush-vs-ahrefs, list the gaps, record accepted and rejected topics here |
| 40 | `act_kktavj7iwb968f` | edits item 31, `/guides/agency-track-ai-visibility-multiple-clients` | To do | | Read tryprofound.com/blog/best-ai-visibility-tools-for-marketing-agencies, list the gaps, record accepted and rejected topics here |

## Claims left out or reworded

| Claim | Why |
|---|---|
| Answers come through an "official API or a licensed data source" | Not supported by the code. Removed from the homepage and sign-in page too |
| US$131 is the price with Claude | It is the price without Claude. With Claude it is US$136 |
| Vayl tracks the Copilot chat app | It reads Copilot Search in Bing, which Bing now titles "Bing AI Mode". Item 1 says so |
| Every engine follows the project's country | Copilot has no country setting, and Gemini is refused for European markets |
| Ahrefs Brand Radar tracks Copilot | Its help centre lists Copilot and its product page does not. Item 1 says both |
| Semrush tracks Perplexity for your own prompts | Only its brand reports include Perplexity |

## To settle before publishing

- The code applies the question limit to each project (`src/lib/services/prompts.ts`),
  while the pages say it is a total for the workspace.
- `published` and `updated` are December 16, 2026. Set them to the merge date if
  it moves.
