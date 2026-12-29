# Sign-in page

Consistent branding, not identical layouts: the website and the phone app each have their own sign-in layout. They share only the design system: palette, type, icons, motion tokens and the real logo.

## Website sign-in (`.lg-*`, `web-v12`)
Name: **split-panel (two-panel) sign-in card**.
- Centered card, rounded 28 px, soft shadow, on an off-white background with soft green wave shapes.
- Left panel: brand green with subtle wave shapes, the real logo (white), a thin line, and the outdoor air-conditioning unit photo at the bottom, faded into the green. No other text.
- Right panel: "v1.2" version badge (top right), **Sign In** heading with a green underline, Email and Password with icons, show / hide eye, full-width Sign In button with a sign-in icon.
- On a narrow browser the two panels stack. Nothing else changes.
- Removed for good: Role Access list, "Staff accounts only", the second logo on the right.

## Phone sign-in (`.pl-*`, `app-v12`)
Name: **single-column sign-in**.
- No top bar, no heading, no split panels, no air-conditioning image.
- Logo centered, no square behind it (transparent PNG parts, dark green), original proportions kept (square box, `object-fit: contain`). A thin green line under it.
- Full-width Email and Password (icons, show / hide eye), Sign In only inside the button.
- Off-white background with soft green waves.
- The page scrolls the active field to the middle so the keyboard never covers it. Works from 320 px wide; no horizontal scroll, no wrapped labels.

## Interactions (both)
| Name | What happens |
|---|---|
| Page fade-in | 450 ms |
| Card rise (website) / form rise (phone) | 500 ms, slides up 12-14 px while fading in |
| Logo entrance | scales in 600 ms, then the needle settles (900 ms) |
| Focus glow | field border turns brand green with a soft ring, 150 ms |
| Button hover / press | brightens on hover; shrinks to 98% on press |
| Loading state | button shows a spinner and "Signing in..." and is disabled, so a double tap sends one request |
| Success | page fades out (250 ms) into the launch splash |
| Reduced motion | entrance animations off |

## What each part is called
| Thing | Name |
|---|---|
| The dark green screen at launch | **Splash screen** (launch / startup screen) |
| Logo animating on it | **Logo animation** (animated logo reveal) |
| Arc drawing on | **Stroke / sweep reveal** |
| Needle swinging and settling | **Settle (spring) animation** |
| Gold rings | **Ripple** |
| Wordmark appearing left to right | **Wipe reveal** |
| Moving bar | **Indeterminate progress bar** |
| Splash logo flying into the sign-in logo | **Shared element transition** (hero transition) |
| White logo turning green | **Colour cross-fade** |
| Fields and button appearing | **Fade-up (staggered)** |
| Eye icon | **Password visibility toggle** |
| Soft green shapes | **Wave accents** |

## Sessions (AL-T42)
The website and the phone app each keep their own sign-in, even in the same browser: storage keys `airlogic-web-auth` and `airlogic-phone-auth`. Signing in, out or switching account on one never touches the other. Sign-out ends only that browser or phone (`scope: "local"`), so the same account stays signed in on other devices, and a new sign-in never ends another session. Roles still come from the account's profile. The phone keeps one account's offline data at a time and clears it when a different account signs in; the website clears its small saved state (read notifications, sync log) when a different account signs in.
