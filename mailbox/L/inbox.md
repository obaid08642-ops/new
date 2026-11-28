# Lane L inbox — admin, patient-app, patient-web (client lint ratchets, no money, no backend)
Read mailbox/L/STRICT.md FIRST (binding, overrides everything else), then mailbox/L/LOOP.md (your permanent loop, never stop), then mailbox/RULES.md. Branch prefix `l/`. Report in mailbox/L/outbox.md (newest on top).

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
