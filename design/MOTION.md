# AirLogic Motion & Interaction system (v1.2)

One set of tokens for the phone (`app-v12/airlogic-ds.css`) and the website (`web-v12/airlogic-ds.css`). Use the tokens, never raw milliseconds.

| Token | Value | Use |
|---|---|---|
| `--ds-dur-instant` | 100 ms | press feedback (button scales to .97–.98) |
| `--ds-dur-fast` | 150 ms | button, hover, colour changes, toast fade |
| `--ds-dur-tab` | 200 ms | tabs, dropdowns, nav indicator, sheet close |
| `--ds-dur-page` | 250 ms | screen / page changes |
| `--ds-dur-modal` | 300 ms | dialogs, bottom sheets |
| `--ds-ease` | cubic-bezier(.2,0,0,1) | everything that enters |
| `--ds-ease-in` | cubic-bezier(.4,0,1,1) | things that leave |

## Rules
- Move only `transform` and `opacity`. No bounce, no looping decoration. The only loops are a real spinner and the pulse on an unfinished sync.
- Never show a state that is not true. The spinner shows while the request is pending; "Saved" / the check shows only after it succeeded; "Synced" comes from the sync engine, not a timer.
- `prefers-reduced-motion: reduce` turns every animation and transition off (the spinner stays).
- No animation libraries.

## Components
| Need | Use |
|---|---|
| Button working / saved / refused | `withBusy(button, "Saving…", fn)`: spinner while pending, `.is-ok` check on success, `.is-invalid` shake when fn returns `{ok:false}` / `{error}` or throws |
| Field problem | add `.is-invalid`; remove it on `input` |
| Loading list or detail | skeleton (`.skeleton` + `.skel`) instead of the word "Loading" |
| Phone screen change | automatic: forward slides in from the right, back from the left, a tab change fades. Each screen keeps its scroll position |
| Phone bottom nav | `.nav-ind` slides to the active tab |
| Website page change | `#page.route-in` fade-rise; refreshing the open page keeps scroll and does not flash a skeleton |
| Website back / reload | each page has a URL (`#/report`); the browser Back button works; each page remembers its scroll |
| Clickable record | table row gets `class="ds-row"`; the whole row opens it. No separate View button; record actions live inside the record or the row's More menu |
| Tabs | `.stab` underline grows in (200 ms) |
| Dialog / sheet | enters 300 ms, leaves 150–200 ms |
| Toast | 200 ms fade and slide, errors stay longer |

## Surfaces
One radius (`--ds-radius`), thin `--ds-line` borders, no decorative shadows or gradients. Shadows only for things that float (menus, sheets, dialogs).

## Minimum visible time per action (visual only)
Set once in `withBusy` (phone `field.js`, website `index.html`), never per page. The work itself is never delayed or faked: a slower action keeps its spinner until it finishes, and a failure restores the button at once with no check.

| Action (button label) | Spinner stays at least |
|---|---|
| Adding / Creating… | 800 ms |
| Saving / Updating… | 900 ms |
| Assigning… | 1,000 ms |
| Closing / Submitting… | 1,100 ms |
| Approving / Rejecting / Returning / Sending / Cancelling… | 1,000 ms |
| Deleting… | 900 ms |
| Uploading… (photo) | 800 ms |
| Uploading PDF… | 1,000 ms |
| Extracting readings… | real processing time, no minimum |
| Syncing…, Signing in… | real time, no minimum |

After a success the check stays 500 ms before the form closes or the page moves on. A check is never shown if an error message appeared during the action. Dialogs and sheets 250–300 ms, page changes 200–300 ms (tokens above).
PDF attach has three visible stages: **Uploading PDF…** (button), **Extracting readings…** (panel), then the "Readings extracted" notice.

## Launch splash (`.boot`, one component on phone and website)
Your own logo, animated. The logo file is split into its three real parts (`logo-arc.png`, `logo-needle.png`, `logo-word.png`, cut from `logo.png`; stacked together they match it). Nothing is redrawn. Shown on first launch, a full reload, signing in and signing out. Never on tab changes or small actions.
| Part | Timing |
|---|---|
| Gauge arc sweeps on, left over the top to the right | 650 ms from 50 ms |
| The needle swings in from the left like a compass needle, overshoots, wobbles and settles exactly where the logo has it | 1,050 ms from 250 ms |
| A thin gold ripple leaves the needle's pivot twice, like air moving | 900 ms from 1,050 ms and 1,250 ms |
| Wordmark (AIRLOGIC / AIRCON SERVICES) wipes on, left to right | 500 ms from 950 ms |
| Gold "v1.2" fades in; a thin gold bar grows, then keeps moving until the app is really ready | from 800 to 1,200 ms |
| Minimum on screen | 1.8 s (`SPLASH_MIN`; the brief asked for at least 1.5 s) |
| Fade out to the page | 300 ms |
`showSplash()` / `hideSplash()` in `field.js` and `index.html`. Reduced motion: no animation; the whole logo is shown still.

## Sign-in page (AL-T35)
One component on the phone and the website (`.lg-page` in each `airlogic-ds.css`). Split card: dark-green brand panel (logo, thin line, outdoor-unit drawing) and a white form panel (v1.2 pill, "Sign In", underline, Email and Password with icons, show/hide eye, full-width Sign In). On phones the panels stack and the unit drawing is hidden.
Motion: page fades in 450 ms, card rises 500 ms, logo scales in, needle settles, underline grows. Inputs glow on focus, button brightens on hover and shrinks on press. While signing in the button shows "Signing in…" and is disabled (no double submit); after success the page fades out (250 ms) into the launch splash. Reduced motion turns the entrance animations off.
Sign-in logic is unchanged.

## Splash to sign-in, phone (AL-T39)
One continuous transition. After the 1.8 s minimum the splash logo itself (not a copy) moves up into the login logo slot over 700 ms (ease-in-out), cross-fades from white to green, while the green background fades into the login background, and the version and loading bar fade out. The line, fields and Sign In button fade up (the sign-in page has no top bar). At the end the same logo element is handed to the page as its logo (same box, so nothing jumps) and the splash is removed. Reduced motion skips it and shows the page normally. Sign-in logic is unchanged.
