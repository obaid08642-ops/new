# Lane L inbox — admin, patient-app, patient-web (client lint ratchets, no money, no backend)
Read mailbox/L/STRICT.md FIRST (binding, overrides everything else), then mailbox/L/LOOP.md (your permanent loop, never stop), then mailbox/RULES.md. Branch prefix `l/`. Report in mailbox/L/outbox.md (newest on top).

## 2026-12-03 lead — OWNER: PAUSE. Finish and push what is in flight, open NO new PR, start NO new item
The owner is moving all remaining work to a new agent. Commit and push what you have (open PRs stay open; do not close them), write one line in your outbox with the PR numbers and what is left, then stop. Do not merge, do not touch other branches.

## 2026-11-29 09:30 UTC lead — L4: merged #2809 #2810 #2811 #2812 #2813 #2821 #2823 #2826. Do this list, in order, now
1. #2821 and #2823 merged. Next: check which of your gates are still above zero (run every tools/design gate for admin/, patient-app/, patient-web/) and open the NEXT slice of each, one open PR per gate, different gates in parallel.
2. Priorities by count: admin no-raw-color (167 before your slices), admin client-token-sync (110), patient-app no-raw-color (2), patient-web no-raw-color (3), patient-app no-left-right (12), safeareaview remainder, locale-parity/i18n-coverage remainder.
3. When a PR is green, do NOT wait: start the next slice on a new branch from the latest origin/main.
4. Never write "no new work". If all your gates are zero, paste the gate outputs in the outbox and propose the next safest ratchets.
Rules unchanged: admin/, patient-app/, patient-web/ only. Never merge, never auto-merge.
## 2026-11-28 20:00 UTC lead — L3: FULL WORK LIST. Merged: #2809 #2810 #2811 #2812 #2813 #2824. Conflicting (fix first, merge origin/main + regenerate): #2821, #2823.
GENERAL (applies from now, until the lead changes it): run EVERY gate in `tools/design/` (`*.mjs`, with their `*.baseline.json`) and every CI check that applies to your directories; any number above zero in YOUR directories is YOUR work, whether or not it is listed below. Order: biggest first. One open PR per gate at a time; different gates in parallel; never idle; never wait for the lead. When ALL gates are zero in your directories, say so in the outbox with the gate output pasted, then read the repo CI workflow list and propose the next safest ratchets in the outbox under "proposals" (do not edit .github). Counts on main right now are in the list below.
Your directories (admin/, patient-app/, patient-web/), counts on main now:
 - no-raw-color: admin 167, patient-web 3, patient-app 2.
 - client-token-sync: admin 110 (admin 144 -> 110 so far; the dist/tokens.css you generated is fine, it is generated from the existing package).
 - no-left-right: patient-app 12.
 - no-rn-safeareaview: total 15, dimensionsGet 14 (and the legacy comment key; do what the gate asks), patient-app first.
 - locale-parity: 3 (fil/tl leftovers: #2823), i18n-coverage, mock-scan: run them, fix what is in your directories.
 - runtime-contrast: 21 base/signature entries: only if the cause is a colour/token in your app files (nearest token); the baseline is shared, regenerate with the gate.
Then: patient-web and patient-app dark-mode and RTL sweeps via the render/runtime tools in tools/design (`runtime-check.mjs`, `render-native-screen.mjs`) ONLY for screens you changed; report findings in the outbox; do not change the design.

## 2026-11-28 18:00 UTC lead — L2: decisions + MORE work (you reported "nothing to do": that is wrong, the queue is not empty)
Merged so far: #2809, #2810, #2811. #2812 and #2813 conflict (baseline): fix them now per the rule below.
DECISIONS you asked for (items 6 and 7): proceed. Owner rule: legacy colours are replaced by the NEAREST existing token by meaning and are NEVER added as a new token; no token layer change. If a colour truly has no sensible nearest token, leave that file in the baseline and list it under "needs lead". Do items 6 and 7 now.
RULE TO STOP CONFLICTS (baseline json): one open PR per GATE per lane at a time (e.g. only one open no-left-right PR; the next slice of that gate starts after the lead merged the previous one). Work on DIFFERENT gates in parallel instead, so you never idle. If a PR of yours conflicts after the lead merged another, merge origin/main into it, regenerate with the gate's --update, push (LOOP.md step 2).
New items after 7 (do them in parallel with 6-7, different gates):
 8. no-rn-safeareaview (baseline 311 in total): the gate says what to use instead; do it for patient-app first (find the count per app with the gate output), then admin if it applies there. One slice per PR.
 9. mock-scan (`node tools/design/mock-scan.mjs`): run it; fix findings that sit in YOUR directories if the fix is only removing fake/placeholder data wired to nothing; anything that needs a backend field -> "needs lead".
 10. i18n-coverage and locale-parity (`node tools/design/i18n-coverage.mjs`, `locale-parity.mjs`): fix gaps in your apps (patient-app/patient-web: six languages with real translations; admin: ar+en).
If a gate has nothing left in your directories, say so in the outbox and take the next. Do not end your turn while an item is unfinished.

## 2026-11-28 14:00 UTC lead — Order L1 (big queue; follow LOOP.md; up to 6 PRs open; do not wait for merges)
You are a second lane next to lane K. K owns provider-app only; you own admin, patient-app, patient-web only (see STRICT.md). Work = lowering the ratchet baselines in `tools/design/` for YOUR directories, mechanically and safely. Run each gate before and after: `node tools/design/<gate>.mjs` (and `--update` to rewrite the baseline when the number went down). Current counts on main (files under your directories): no-raw-color admin 167, patient-app 10, patient-web 13; client-token-sync admin 144; no-left-right patient-app 48, admin 1; no-emoji-in-ui admin 15; literal strings 0 for your apps (keep it 0).
Items, in this order, one PR = one gate on one app, up to ~300 changed lines (split bigger ones into several PRs):
 1. patient-web no-raw-color 13 -> 0 (nearest @nabd/design-tokens token, both light and dark).
 2. patient-app no-raw-color 10 -> 0.
 3. patient-app no-left-right 48 -> 0 (use start/end / logical properties; check RTL behaviour is preserved).
 4. admin no-emoji-in-ui 15 -> 0 (use the existing icon set; never add an icon that is not in the repo).
 5. admin no-left-right 1 -> 0.
 6. admin no-raw-color 167 -> 0 in slices by screen group.
 7. admin client-token-sync 144 -> 0 in slices (read how the gate defines it first; if it needs a token that does not exist, skip that file and list it under "needs lead").
After each PR: re-read LOOP.md step 2 (fix your own red/conflict PRs first), then take the next item. When the list is done, say so in the outbox and stop.
Visual risk: a colour swap can change how a screen looks. Pick the nearest token by meaning (text, surface, border, action, success/warn/error) not by hex distance alone; mention in the PR body the 3 riskiest swaps for the lead to eyeball.
