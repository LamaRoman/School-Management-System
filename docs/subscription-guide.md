# Zentara Shikshya — Subscription guide

This guide describes the implemented subscription workflow and the proposed initial price structure. Prices and allowances are editable by the Super Admin; they are not a fixed public price commitment. All billing dates and times displayed to schools are in Nepal time.

## 1. What each package includes

Each higher plan includes the features below it.

| Feature | Basic | Standard | Pro |
|---|:---:|:---:|:---:|
| School profile, admissions, students, staff and teacher assignments | ✓ | ✓ | ✓ |
| Attendance, exams, marks, results, report cards and promotion | ✓ | ✓ | ✓ |
| Observations and assessments | ✓ | ✓ | ✓ |
| Basic fee setup, collection, balances and receipts | ✓ | ✓ | ✓ |
| Calendar, academic setup and core notices | ✓ | ✓ | ✓ |
| Exam seating | — | ✓ | ✓ |
| Certificates | — | ✓ | ✓ |
| Dedicated accountant account and workspace | — | ✓ | ✓ |
| Advanced fee notices, arrears and detailed fee reports | — | ✓ | ✓ |
| Class and term analytics | — | ✓ | ✓ |
| Parent portal, including manual bank-payment proof | — | ✓ | ✓ |
| Full accounting, journals and financial statements | — | — | ✓ |
| Inventory and stock | — | — | ✓ |
| School website integration, gallery and announcements | — | — | ✓ |

On Basic, the school administrator can handle core fee collection without a dedicated accountant account. Fee statements can be previewed without issuing an official fee notice; new notice issuance is a Standard/Pro feature. The distinction between features and staff permissions still applies: a role does not automatically gain authority over everything within its school's plan.

### Illustrative initial prices (NPR)

| Active enrollment band | Basic monthly / annual | Standard monthly / annual | Pro monthly / annual |
|---|---:|---:|---:|
| Up to 300 students | 1,500 / 15,000 | 2,500 / 25,000 | 4,000 / 40,000 |
| 301–600 students | 2,500 / 25,000 | 3,500 / 35,000 | 5,000 / 50,000 |
| 601–1,000 students | 3,500 / 35,000 | 4,500 / 45,000 | 6,000 / 60,000 |
| Above 1,000 students | Custom quote | Custom quote | Custom quote |

The Super Admin can edit monthly and annual prices and each enrollment band. Student count provides quote guidance, not an automatic charge or admission limit. Actual payments and agreed dates are recorded manually after confirmation.

### Optional Attend Xpress staff attendance

Available on any active plan when explicitly assigned. Indicative price: NPR 500/month or 5,000/year for the first 25 staff; every additional staff seat is NPR 20/month or 200/year. The Super Admin records eligibility and seats. Actual Attend Xpress account creation and integration are separate and not provisioned automatically by this subscription feature.

### Website storage and parent payment receipts

- Pro website media (gallery and announcement images together) defaults to 500 MiB. The Super Admin can change the default or set a school-specific limit. The compressed stored image limit defaults to 2 MiB and can be configured from 1–15 MiB. Images may be optimized to fit, subject to the source-upload safety limits. If the combined quota is reached, new uploads stop; the existing gallery is not automatically deleted.
- Standard and Pro parent portal supports manual bank payment proofs. The school administrator configures the school's payment QR; the parent uses their bank app and uploads private proof. The accountant confirms actual bank receipt before an official fee receipt and allocation are posted, once only. A screenshot itself is not payment.
- The Super Admin controls the private receipt image cap, default 20 KB, configurable 5–1,024 KB. Images are trimmed/optimized only when readable detail can be preserved; otherwise rejected rather than severely compressed. Existing rejected proof shows its reason and directs the parent to the accountant. Automatic proof retention/purge schedules and a replacement/resubmission workflow for rejected reference numbers remain future suggestions, not implemented behavior.

## 2. Who sees and controls subscriptions?

**Super Admin**: creates and configures paid terms; records confirmed payment amount/reference and reason; assigns or renews plans; schedules tier changes at the paid term end; assigns, extends, shortens or ends trials; chooses school-specific gallery limits and attendance add-on seats; reviews the subscription event history. Default trial lengths (initial Standard 14 days and Pro 30 days) and grace days are configurable. Trials are not offered on Basic.

**School Admin**: sees full current plan and dates only on the dedicated web Subscription page and mobile Profile > Subscription plans, where Basic, Standard and Pro can be compared with current published prices. The dashboard is normally clean: an amber alert appears only when a paid term or active trial ends within seven days or the paid plan is in grace; a red alert appears for expired or unassigned access. Internal pages do not display the billing banner. A confirmed advance renewal suppresses the relevant reminder, including a recorded next paid term that starts at the exact current expiry. Contact Zentara to request a trial, renewal or upgrade. The comparison itself does not activate or pay for a plan.

**Teachers, accountants and parents**: receive only feature access and neutral restrictions relevant to their role. They do not see the school's plan name, pricing, renewal/trial dates, grace details or add-on seats. They can continue permissible activities while the school has access. When editing is restricted, they receive a neutral instruction to contact the school administrator. These restrictions are enforced on the server, not just hidden from the interface.

## 3. Paid periods, renewal and grace

A paid subscription has an exact agreed start and end. A configurable grace period (default 7 days; 0–30 days) follows the original paid end. Grace maintains the paid access while payment is being arranged; it is not an extension of a paid term.

| Example: same-tier Standard renewal | New term |
|---|---|
| Current paid term ends 1 February 09:00; school pays on 28 January before expiry | Renew from 1 February 09:00. Existing access continues without interruption. |
| Current paid term ends 1 February 09:00, 7-day grace; school pays 5 February 09:00 | Renew from 1 February 09:00, not 5 February. No additional paid days from grace. |
| Grace ended exactly 8 February 09:00; payment/activation is 10 February 09:00 | New term begins 10 February 09:00, not 1 February or 8 February. Access was read-only until reactivated. |

The Super Admin form anchors renewal dates to the original expiry during active/grace access. The server rejects a contradictory start. A renewal after grace uses the actual recorded activation/payment date, with no retroactive grace. The end date is determined by the agreed billing term. Monthly/annual examples use calendar month/year dates; custom dates are possible.

A paid tier change normally is scheduled for the existing paid term's end; a scheduled term activates at that exact boundary without requiring manual follow-up. Purchasing the tier of an active or completed free trial is the immediate-conversion exception described below. A school does not receive a free Basic plan just because a paid subscription ends.

## 4. Trials do not stop the original paid clock

Standard and Pro trials can be configured independently by school. They grant temporary additional access, not payment or a new grace allowance. The original paid plan's start, end and grace expiry are retained. The Super Admin can adjust a running trial within configured duration limits or end it immediately.

Example: Standard expires in **2 days**. A **7-day Pro trial** begins today; Standard has its original 7-day grace.

- Days 0–7: Pro trial access remains available.
- Day 2: Standard paid term ends; its original seven-day grace expires on day 9. No extra time is added because Pro trial is active.
- Day 7: Pro trial ends without purchase. Standard is still in its remaining grace for two days. Pro-only features become read-only where historical records exist.
- Day 9: Original Standard grace ends. Previously accessible records remain readable; changes are restricted. No free Basic assignment, no deletion.

If Standard has 25 paid days remaining when a seven-day Pro trial begins, 18 paid days remain when the trial ends. If the base plan is already beyond grace when a trial expires (or there never was a paid base), the school becomes read-only instead of falling back to free Basic.

### Purchasing a trial plan

If the school purchases Pro on day 4 of the above trial, the new paid Pro term starts on day 4, its recorded purchase/activation date. The Pro trial ends immediately. It is not billed back to day 0, nor forced to begin on the original Standard expiry. If the school instead purchases Pro on day 10 after the trial and Standard grace have ended, the paid term starts on day 10. The free trial is never billed retroactively.

If the school renews its original Standard paid plan while a separate Pro trial remains active, that same-tier renewal anchors to the original Standard expiry during paid/grace access. The trial may continue to its agreed end; it does not delay the renewed Standard clock.

## 5. Subscription emails and payment recording

The reminder scheduler is implemented. When enabled with configured email delivery, it targets the school's contact and active school-administrator accounts, deduplicated. The policy sends relevant reminders once per phase:

- Seven days before the paid term ends: payment/renewal reminder.
- Two days before the grace period ends: final grace reminder, if the renewal has not been recorded.
- When grace ends: notice that paid access ended and the school is now read-only, or that an active higher-tier trial continues only until its own end.
- Two days before a trial ends, and at trial end: trial reminder and fallback information, unless the relevant paid subscription has already been purchased.

Reminders include the exact Nepal-time dates. If the school has already paid but the Super Admin has not recorded its renewal, the email says to disregard it and contact Zentara. Once a valid renewal or conversion is recorded, obsolete reminders are suppressed. No automatic bank charge or payment gateway is invoked. Live delivery is deliberately disabled in local QA; the worker is opt-in for deployment.

## 6. Expiry and deletion

- **Active:** normal plan features are available subject to staff permissions.
- **Grace:** original paid access continues temporarily until the exact grace boundary; School Admin sees the warning.
- **Trial:** temporary plan access only for that interval; the underlying term continues independently.
- **Expired:** historical data remains readable according to prior access; new entries and changes are blocked until renewal. Certificates are generated documents rather than saved records: previously downloaded certificates remain on the school’s device, but the system cannot generate new certificates without active certificate access. Security actions such as changing passwords remain possible.
- **Unassigned:** a newly created school has no paid plan or active trial and can only read available records until explicitly assigned a plan or eligible trial.

Subscription expiry is not school deletion. Permanent deletion is a distinct Super Admin process with its own explicit schedule and safeguards. Subscription changes record who acted, what changed, and the stated reason; confirmed payment amount/reference can also be recorded. Accounting, school and parent data is not erased by plan expiry, downgrades or trial expiry.

## 7. Release and QA

The subscription lifecycle, role-specific API access, admin-only web and mobile comparison, and neutral non-admin access behavior are implemented in local source. Dedicated synthetic testing verified exact grace boundaries, same-tier renewal before/during/after grace, purchases during and after trial, scheduler fallback, role privacy, and no free Basic fallback. No real subscription payment or customer data was changed. Pending release steps remain: owner review, consolidated pre-release acceptance, isolated Railway Staging migration/regression, and explicit production release approval. Live reminder delivery must be enabled only after reviewing the deployment email configuration.

### Scheduled school deletion

A Super Admin may withdraw a scheduled deletion before the exact deadline; records remain and school access stays suspended until explicitly reactivated. New schedules preserve individual account status and revoke sessions. Schedules created under the earlier release may have individually disabled accounts; withdrawal does not guess their previous states. Delete now requires typed confirmation and starts irreversible cleanup; a failed storage cleanup remains due for retry. Missing subscriptions are unassigned/read-only. No subscription expiry deletes records.

### Automatic monthly fee income recognition (local pending release)

- Automatic monthly recognition is enabled by default in normal local and production runtime. No activation date is required. Explicit `AUTO_FEE_RECOGNITION_ENABLED=false` pauses the scheduler for isolated testing or emergency operator recovery; the accountant never sees a manual posting option.
- At startup and once daily shortly after Nepal midnight, the existing API processes eligible accounting-backed monthly fee receipts after their billing month closes. Monthly income posts on the period's final day, or the actual receipt date if paid later. New late receipts also trigger a best-effort catch-up only after the payment/parent approval transaction commits.
- Every eligible, unrecognized linked monthly payment is processed even when paid in a past period; existing recognized journals are never reposted. Corrected, non-monthly, unlinked historical or future receipts are excluded. The manual posting endpoint rejects requests.
- Only active schools with writable accounting entitlement are processed. Books locking, existing recognition links, journal fingerprint and clearing balance validation prevent duplicate or overdrawn entries. A blocked batch remains pending for review. Automatic journals and audit actions are explicitly marked; the required creator reference points to the originating receipt's actor.
