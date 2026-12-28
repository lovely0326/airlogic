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
