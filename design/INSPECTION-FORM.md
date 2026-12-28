# Inspection Form and Readings (v1.2)

Manual inspection and PDF measurements are separate. A technician types PH 1 to PH 4. The Fieldpiece categories come only from the measurement report PDF. All seven categories stay visible everywhere readings are shown.

## The seven reading categories (same names on phone and website)
| Category | Keys | Source |
|---|---|---|
| PH 1 — Outdoor OFF | k01–k08 | typed on the phone |
| PH 2 — Outdoor ON | k09–k12 (Line Voltage, Amp Draw L1–L3) | typed |
| PH 3 — Indoor Unit | k13–k16 (Anemometer CFM, Coil & Fins, Drain Pan, Wires tactile) | typed |
| PH 4 — Line Set | k17–k21 (Insulation Tape, Wire Condition, Condensation, Leak Check, Tech Notes) | typed |
| Fieldpiece — Air Side | k22–k37 | PDF only |
| Fieldpiece — Refrigerant Side | k38–k49 | PDF only |
| Fieldpiece — Manometer Pressure | k50–k52 (P1, P2, P1 − P2) | PDF only |

Older database rows (k53–k59: Megger tests, drain line, blower, motor, outdoor airflow) are kept and shown in readings views. They are not on the phone form.

## Rules
- The manual form shows PH 1–4 only. There is no typing box for Air Side, Refrigerant Side or Manometer, and none is to be added.
- "Attach Measurement Report PDF" sits after PH 4. It shows the file name and a compact status. PDFs are listed apart from equipment photos.
- Attaching a Job Link PDF reads the readings automatically ("Extracting readings…" then "Readings extracted"). They are saved with the checklist when the technician taps Next or Submit, with the units the report uses.
- A reading already saved on the unit is never overwritten. A different PDF value is flagged ("different from the saved reading") with Use PDF / Keep mine.
- Blank or dash in the PDF is not zero. A 0.0 placeholder is not a reading. Nothing is made up: a missing value stays "Not recorded".
- Visits signed off before the Fieldpiece rows existed still show all seven categories; the missing ones read "Not recorded" (display only, nothing is written).
- Units: °C, %, Btu/lbm, CFM, BTU/h, psi. Superheat and subcooling are °C.

## Inspection form navigation (phone)
`← Prev`, dots 1–4, then one primary button: steps 1–3 say **Next →**, step 4 says **Submit**. Read-only visits say **Close** on step 4. Saving, validation and submission are unchanged. Same size, spacing and style on every step (one button system).

## Action wording (loading, then success)
Saving…, Submitting…, Assigning…, Updating…, Approving…, Returning…, Syncing…, Signing in…, Extracting readings… (PDF), Preparing file… (download, then "Download ready"). Delete, Reject, Close Job and Upload wording is still to do.
