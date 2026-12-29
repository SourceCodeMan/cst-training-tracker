// Privacy Policy, Terms of Use and Safety Disclaimer for RangeLogix (rangelogix.com),
// operated by C6 Enterprises LLC. DRAFT: written to be reviewed by a lawyer before launch.
// Text in [square brackets] is a placeholder the lawyer must fill in or confirm.
import { h } from '../util.js';

export const COMPANY = 'C6 Enterprises LLC';
export const COMPANY_URL = 'https://c6ellc.com';
const PRIVACY_EMAIL = 'privacy@c6ellc.com';
const UPDATED = 'December 10, 2026';
const APP = 'RangeLogix';
export const APP_URL = 'https://rangelogix.com';

const mail = (a) => h('a', { href: 'mailto:' + a }, a);
const link = (href, text) => h('a', { href }, text);

function page(el, { title, lead, sections }) {
  el.append(h('article', { class: 'card legal' },
    h('p', { class: 'mk-kicker' }, 'Legal'),
    h('h1', null, title),
    h('p', { class: 'mk-lead' }, lead),
    h('p', { class: 'muted small' }, `Last updated: ${UPDATED}`),
    h('div', { class: 'notice', role: 'note' }, h('strong', null, 'Draft pending legal review. '),
      'This page has not yet been reviewed by an attorney and may change before it is final.'),
    h('nav', { class: 'legal-toc', 'aria-label': 'Contents' }, h('h2', null, 'Contents'),
      // In-page jumps scroll instead of changing the hash, which the app uses for routing.
      h('ol', null, sections.map(([id, head]) => h('li', null, h('a', { href: '#legal-' + id, onclick: (e) => { e.preventDefault(); document.getElementById('legal-' + id)?.scrollIntoView({ behavior: 'smooth' }); } }, head))))),
    sections.map(([id, head, ...body], i) => h('section', { id: 'legal-' + id },
      h('h2', null, `${i + 1}. ${head}`), ...body)),
    h('p', { class: 'muted small' }, `${APP} is developed and operated by ${COMPANY}, Greenville, South Carolina, United States. `,
      link('#/privacy', 'Privacy Policy'), ' · ', link('#/terms', 'Terms of Use'), ' · ', link('#/disclaimer', 'Safety Disclaimer'))));
}
const p = (...c) => h('p', null, ...c);
const ul = (...items) => h('ul', null, items.map((x) => h('li', null, ...[].concat(x))));
const caps = (...c) => h('p', { class: 'legal-caps' }, ...c);

export function privacyPage(el) {
  page(el, {
    title: 'Privacy Policy',
    lead: `How ${COMPANY} collects, uses, shares and protects personal information in ${APP}.`,
    sections: [
      ['scope', 'Who we are and what this covers',
        p(`This Privacy Policy is issued by ${COMPANY} ("C6", "we", "us"), a limited liability company based in Greenville, South Carolina, United States. It applies to the ${APP} website at rangelogix.com and the ${APP} web application, including its offline and tablet features (the "Service").`),
        p('It supplements the general C6 privacy policy at ', link(COMPANY_URL + '/privacy/', 'c6ellc.com/privacy'), '. Where the two differ about this Service, this page governs.'),
        p('The Service is used by training organizations: businesses, churches, agencies and other groups ("Organizations"), and the instructors who run their training sessions ("Instructors"). An Organization or Instructor decides who is added to its roster and sessions. For records that an Organization or Instructor enters about its own people, that Organization or Instructor is responsible for having a lawful basis and any notice or consent needed to do so, and C6 processes those records on its behalf.')],
      ['short', 'The short version',
        ul('We collect what is needed to run training records: names, contact details, attendance and scores.',
          'Your name and scores are visible to the other people in the training sessions you are part of. Organization leaders and Instructors see more, as described below.',
          'We do not sell or rent personal information, and we do not use advertising networks or cross-site tracking.',
          'Card payments are handled by Stripe. We never see or store card numbers.',
          'Archived records are deleted for good five years after they are archived.',
          `You can ask to see, correct or delete your information by emailing ${PRIVACY_EMAIL}.`)],
      ['collect', 'Information we collect',
        h('h3', null, 'Information you or your Organization provide'),
        ul([h('strong', null, 'Account details: '), 'name, email address, a password (stored only as a salted one-way hash), the role you sign up for, and, for Instructors, an optional business name.'],
          [h('strong', null, 'Roster details: '), 'the Organization you belong to, and, where your Organization records it, the expiration date of your concealed weapons permit.'],
          [h('strong', null, 'Training records: '), 'sessions and classes you are enrolled in, sign-ups and check-ins, course results (times, hits, procedural penalties, points down and final scores), goals and qualification status.'],
          [h('strong', null, 'Organization details: '), 'name, logo, join codes, plan, and the people who lead it.'],
          [h('strong', null, 'Imported files: '), 'roster spreadsheets, PractiScore match and results files, and shot-timer exports uploaded by an administrator, Instructor or leader.'],
          [h('strong', null, 'Score-sheet photos: '), 'if an administrator uses the photo scan feature, the photo of a paper score sheet and the names on it.'],
          [h('strong', null, 'Feedback: '), 'anything you send through the Feedback button, with the page you sent it from.']),
        h('h3', null, 'Information collected automatically'),
        ul([h('strong', null, 'Server logs: '), 'IP address, the page or endpoint requested, time, and browser user-agent, used for security and troubleshooting.'],
          [h('strong', null, 'Audit records: '), 'a record of significant changes (for example who changed a score or a roster) so that training records can be trusted.'],
          [h('strong', null, 'Device storage: '), 'see "Cookies and device storage" below.']),
        p('We do not ask for precise location, government identification numbers, or health information, and we ask that you do not enter them anywhere in the Service.')],
      ['use', 'How we use information',
        ul('To provide the Service: keeping training records, running sessions and classes, showing scoreboards, and calculating qualification status.',
          'To let Organizations and Instructors manage their own people, including reminders about expiring permits.',
          'To secure the Service, prevent abuse and fraud, and investigate problems.',
          'To process payments and manage subscriptions.',
          'To respond to you, and to improve the Service using the feedback you send.',
          'To comply with law and enforce our Terms of Use.'),
        p('We do not use personal information for advertising, sell it, or build profiles of you for any purpose unrelated to the Service.')],
      ['visible', 'Who can see your information in the Service',
        ul([h('strong', null, 'Other people in your sessions '), 'can see your name, Organization and scores on the Team Board and on any TV or kiosk display the Instructor puts up at the range. Kiosk displays do not show permit dates.'],
          [h('strong', null, 'Leaders of your Organization '), 'can see and edit your roster details, permit date and all of your training records.'],
          [h('strong', null, 'Instructors, their delegates and range officers '), 'can see and record results for everyone in the sessions they run.'],
          [h('strong', null, 'The program administrator '), '(C6) can see everything in the Service in order to operate and support it.']),
        p('Scoreboards can be exported to a spreadsheet by the people allowed to see them. Once exported, that copy is under the control of the person who exported it.')],
      ['share', 'Service providers and other disclosures',
        p('We use the following kinds of providers to run the Service. They may process personal information only to provide their service to us, under their own terms and privacy commitments:'),
        ul([h('strong', null, 'Hosting and network: '), 'the providers that run our servers and databases and filter malicious traffic. [List the hosting provider(s) once chosen.]'],
          [h('strong', null, 'Email delivery: '), 'when you ask to reset your password, your name, email address and the reset link go to Resend, which delivers our email. See ', link('https://resend.com/legal/privacy-policy', 'resend.com/legal/privacy-policy'), '.'],
          [h('strong', null, 'Payments: '), 'Stripe, Inc. processes subscription payments. Stripe receives card and billing details directly; we receive only the outcome and a customer reference. See ', link('https://stripe.com/privacy', 'stripe.com/privacy'), '.'],
          [h('strong', null, 'Score-sheet reading: '), 'when an administrator uses the photo scan feature, the photo and the list of course names are sent to Anthropic, PBC, whose AI model reads the sheet and returns the values for the administrator to check. Under Anthropic’s commercial terms, data sent through its API is not used to train its models. See ', link('https://www.anthropic.com/legal/privacy', 'anthropic.com/legal/privacy'), '. The feature is off unless the operator turns it on.']),
        p('We may also disclose information: when you ask us to; when required by law, subpoena or court order; to protect the rights, property or safety of users, the public or C6; or as part of a merger, acquisition or sale of the Service, in which case the acquirer will be bound by this policy and you will be notified.')],
      ['cookies', 'Cookies and device storage',
        ul('A strictly necessary cookie keeps you signed in. It is marked HttpOnly and is not readable by scripts.',
          'Your browser keeps a copy of your account details and recent pages so the Service, especially Range Entry, works without a connection. Scores entered offline wait on the device until they can be sent.',
          'Signing out clears this stored copy.'),
        p('We do not use analytics, advertising or third-party tracking cookies.')],
      ['keep', 'How long we keep information',
        ul('Active accounts, rosters and training records are kept while the account or Organization is active, so that training history is available.',
          'When a person or Organization is archived, the records are kept for five (5) years and then permanently deleted. This preserves training history for safety and liability purposes for a reasonable period.',
          'Routine backup copies are replaced on a rolling basis, so deleted information can remain in a backup for about two weeks.',
          'If you delete your login, your account is removed, but training records your Organization or Instructor holds about you stay with that roster until they are archived and age out, unless you ask us to delete them as described below.',
          'Server logs are kept for a short period and rotated automatically. Payment and transaction records are kept as long as tax and accounting law requires.',
          'Score-sheet photos are used to read the sheet and are not stored by the Service after reading. [Confirm against the provider’s retention terms.]')],
      ['security', 'Security',
        p('The Service is served over HTTPS. Passwords are stored only as salted one-way hashes. Access is limited by role as described above, and significant changes are recorded in an audit log. No system is perfectly secure. If a breach affects your personal information, we will notify you and any affected Organization as required by law, and tell you plainly what happened and what to do.')],
      ['rights', 'Your choices and rights',
        p('Wherever you live, you may ask us to: tell you what personal information we hold about you; give you a copy; correct it; delete it (subject to records we must keep by law or that your Organization needs to keep for safety records); or restrict or object to a particular use. You can also correct many details yourself under Edit profile, and an Organization leader can correct roster details.'),
        p('Email ', mail(PRIVACY_EMAIL), '. We will acknowledge your request and respond within 30 days, after reasonable verification that the request is yours. If your request concerns records an Organization or Instructor entered, we may refer it to them or act on their instructions. We will not treat you differently for exercising these rights.'),
        p('Residents of California, Colorado, Connecticut, Virginia, Utah, Texas and other states with comprehensive privacy laws have the rights above plus the right to appeal a refused request. C6 does not sell personal information or share it for cross-context behavioral advertising, and has not done so in the past twelve months.')],
      ['intl', 'If you are outside the United States',
        p('The Service is operated from the United States, and information is stored and processed there. If you use it from another country, your information is transferred to the United States, where data protection law may differ from your own.')],
      ['children', 'Children',
        p('The Service is intended for adults. It is not directed to children under 13, and we do not knowingly collect personal information from them. Anyone under 18 may take part only with the permission and supervision of a parent or guardian and the Organization. If you believe a child under 13 has provided personal information, email ', mail(PRIVACY_EMAIL), ' and we will delete it.')],
      ['changes', 'Changes to this policy',
        p('We will update this policy when our practices change. The date at the top shows the current version. For a material change that reduces the protection of information already collected, we will give notice in the Service before it takes effect.')],
      ['contact', 'Contact',
        p('Privacy questions or requests: ', mail(PRIVACY_EMAIL), '. ', COMPANY, ', Greenville, South Carolina, United States. [Postal address for formal notices.]')],
    ],
  });
}

export function termsPage(el) {
  page(el, {
    title: 'Terms of Use',
    lead: `The agreement between you and ${COMPANY} for using ${APP}.`,
    sections: [
      ['agree', 'Agreement to these terms',
        p(`These Terms of Use ("Terms") are a binding agreement between you and ${COMPANY} ("C6", "we", "us"), which develops and operates ${APP} at rangelogix.com (the "Service"). By creating an account or using the Service you agree to these Terms, to the `, link('#/privacy', 'Privacy Policy'), ', and to the ', link('#/disclaimer', 'Safety Disclaimer'), ', which are part of these Terms. If you use the Service for an organization, you agree on its behalf and confirm you have authority to do so. If you do not agree, do not use the Service.')],
      ['service', 'What the Service is',
        p('The Service is a record-keeping tool. It helps training organizations and instructors schedule classes, check people in, record course results and track progress. C6 does not provide firearms training, instruction, range supervision, certification, licensing or legal advice, and does not employ, vet, certify or supervise any instructor, range officer, organization or participant.')],
      ['accounts', 'Accounts and eligibility',
        ul('You must be at least 18 years old, or have the permission and supervision of a parent or guardian and your organization, and be legally permitted to take part in the training recorded.',
          'Give accurate information and keep it current. You are responsible for keeping your password confidential and for everything done under your account. Tell us promptly at ' + PRIVACY_EMAIL + ' if you suspect unauthorized use.',
          'Organizations and Instructors are responsible for who they add, the roles they grant, and the accuracy of the records they keep, and for having any notice or consent needed to add people’s information.')],
      ['use', 'Acceptable use',
        p('You agree not to:'),
        ul('enter false, misleading or someone else’s scores or records, or impersonate anyone;',
          'enter information you have no right to share, or sensitive information the Service does not ask for (such as government ID numbers or health information);',
          'try to access data, accounts or areas you are not authorized to see, or probe, scan or test the Service’s security without our written permission;',
          'interfere with or overload the Service, or use automated means to access it except through features we provide;',
          'copy, resell or reverse engineer the Service except as the law allows; or',
          'use the Service for anything unlawful or to harass or harm anyone.')],
      ['content', 'Your content',
        p('You and your organization keep ownership of the records and files you put in the Service ("Your Content"). You grant C6 a non-exclusive, worldwide, royalty-free license to host, copy, process, display and transmit Your Content only as needed to operate, secure, support and improve the Service and as described in the Privacy Policy. You confirm that you have the rights needed to grant this license. Feedback you send may be used by C6 without obligation to you.')],
      ['ip', 'Our intellectual property',
        p(`The Service, its software, design, text and graphics are owned by ${COMPANY} or its licensors and protected by intellectual property laws. We grant you a limited, revocable, non-exclusive, non-transferable right to use the Service under these Terms. Course names and standards entered by an organization belong to that organization or their originators; their appearance in the Service does not mean they are endorsed by or affiliated with C6.`)],
      ['pay', 'Plans, payment and cancellation',
        p('Some plans may be paid. Prices are shown on the ', link('#/pricing', 'Pricing'), ' page and may change with advance notice. Paid plans renew automatically until cancelled. Payments are processed by Stripe under its terms. Unless the law requires otherwise, fees already paid are not refundable. If a subscription lapses, the organization may lose access to paid features, but its records are kept as described in the Privacy Policy. Taxes are your responsibility where applicable. [Confirm refund, renewal-notice and cancellation terms with counsel.]')],
      ['third', 'Third-party services',
        p('The Service relies on third parties, including hosting providers, Stripe for payments, and Anthropic for the optional score-sheet reading feature, and can import files made by other software such as PractiScore and shot-timer apps. C6 is not responsible for third-party services, and the Service is not affiliated with or endorsed by the makers of software whose files it can import.')],
      ['risk', 'Firearms training: assumption of risk',
        caps('FIREARMS TRAINING AND LIVE-FIRE ACTIVITIES ARE INHERENTLY DANGEROUS AND CAN RESULT IN SERIOUS BODILY INJURY, DEATH, AND PROPERTY DAMAGE. YOU ACKNOWLEDGE THAT C6 DOES NOT CONDUCT, SUPERVISE OR CONTROL ANY TRAINING, CLASS, RANGE OR ACTIVITY RECORDED IN THE SERVICE, AND THAT YOUR PARTICIPATION IN ANY SUCH ACTIVITY IS VOLUNTARY AND AT YOUR OWN RISK. TO THE FULLEST EXTENT PERMITTED BY LAW, YOU ASSUME ALL RISKS ARISING FROM THAT PARTICIPATION.'),
        p('Please read the ', link('#/disclaimer', 'Safety Disclaimer'), ', which is part of these Terms.')],
      ['warranty', 'No warranty',
        caps('THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE", WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED OR STATUTORY, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT AND ACCURACY. C6 DOES NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, SECURE OR ERROR-FREE, THAT SCORES, CALCULATIONS, QUALIFICATION STATUS, PERMIT REMINDERS OR IMPORTED OR SCANNED DATA WILL BE ACCURATE OR COMPLETE, OR THAT DATA WILL NOT BE LOST. YOU ARE RESPONSIBLE FOR CHECKING RECORDS AND KEEPING ANY COPIES YOU NEED.')],
      ['liability', 'Limitation of liability',
        caps('TO THE FULLEST EXTENT PERMITTED BY LAW, C6 ENTERPRISES LLC AND ITS MEMBERS, MANAGERS, EMPLOYEES, CONTRACTORS AND AGENTS WILL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF PROFITS, REVENUE, DATA OR GOODWILL, OR FOR ANY BODILY INJURY, DEATH OR PROPERTY DAMAGE ARISING FROM ANY TRAINING, CLASS OR FIREARMS ACTIVITY, ARISING OUT OF OR RELATED TO THE SERVICE OR THESE TERMS, WHETHER IN CONTRACT, TORT (INCLUDING NEGLIGENCE) OR ANY OTHER THEORY, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.'),
        caps('C6’S TOTAL LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATED TO THE SERVICE OR THESE TERMS WILL NOT EXCEED THE GREATER OF (A) THE AMOUNTS YOU PAID C6 FOR THE SERVICE IN THE TWELVE (12) MONTHS BEFORE THE EVENT GIVING RISE TO THE CLAIM, OR (B) ONE HUNDRED U.S. DOLLARS ($100).'),
        p('Some jurisdictions do not allow certain limitations, so some of the above may not apply to you. Nothing in these Terms limits liability that cannot be limited by law.')],
      ['indemnity', 'Indemnification',
        p(`You agree to defend, indemnify and hold harmless ${COMPANY} and its members, managers, employees, contractors and agents from and against any claims, liabilities, damages, losses and expenses, including reasonable attorneys’ fees, arising out of or related to: (a) your use of the Service; (b) Your Content; (c) your violation of these Terms or of any law or the rights of another person; or (d) any training, class, range activity or firearms use that you conduct, supervise, organize or take part in.`)],
      ['end', 'Suspension and termination',
        p('You may stop using the Service at any time and may delete your login from your account menu. We may suspend or end access for anyone who breaches these Terms, creates risk for others or for C6, or where required by law, and we may change or discontinue the Service with reasonable notice where practical. Sections that by their nature should survive termination, including Your Content, assumption of risk, no warranty, limitation of liability, indemnification and governing law, will survive.')],
      ['law', 'Governing law and disputes',
        p('These Terms are governed by the laws of the State of South Carolina, without regard to its conflict-of-laws rules. Any dispute arising out of or related to these Terms or the Service will be brought exclusively in the state or federal courts located in [Greenville County], South Carolina, and you consent to their jurisdiction. Before filing a claim, each party agrees to try to resolve the dispute informally by written notice and good-faith discussion for at least thirty (30) days. [Counsel to decide whether to add binding arbitration, a class-action waiver, and a jury-trial waiver.]')],
      ['general', 'General',
        p('These Terms, with the Privacy Policy and Safety Disclaimer, are the entire agreement between you and C6 about the Service. If any provision is found unenforceable, the rest remain in effect. Our failure to enforce a provision is not a waiver. You may not assign these Terms without our consent; we may assign them in connection with a merger, acquisition or sale of the Service. Neither party is liable for delays caused by events beyond its reasonable control.')],
      ['changes', 'Changes to these terms',
        p('We may update these Terms. The date at the top shows the current version. For material changes we will give notice in the Service, and may ask you to accept the new Terms before continuing to use it. Continuing to use the Service after a change takes effect means you accept it.')],
      ['contact', 'Contact',
        p('Questions about these Terms: ', mail(PRIVACY_EMAIL), ' or the ', link(COMPANY_URL + '/support/', 'C6 support form'), '. ', COMPANY, ', Greenville, South Carolina, United States. [Postal address for legal notices.]')],
    ],
  });
}

export function disclaimerPage(el) {
  page(el, {
    title: 'Safety Disclaimer',
    lead: 'Important limits on what this app is, and what it is not.',
    sections: [
      ['records', 'A record-keeping tool, not training',
        p(`${APP} records classes, attendance and course results. ${COMPANY} does not provide firearms instruction, range safety supervision, certification or qualification, and is not responsible for how any class or range is run. Instructors, range officers and organizations are independent of C6 and solely responsible for their training, their ranges and the safety of everyone present.`)],
      ['danger', 'Firearms are dangerous',
        caps('LIVE-FIRE TRAINING CARRIES A RISK OF SERIOUS INJURY OR DEATH. ALWAYS FOLLOW THE FUNDAMENTAL RULES OF FIREARM SAFETY, THE RULES OF YOUR RANGE, AND THE COMMANDS OF THE RANGE OFFICER. NOTHING IN THIS APP REPLACES QUALIFIED, IN-PERSON INSTRUCTION AND SUPERVISION.'),
        p('Do not use this app while handling a firearm. Scores should be entered by a person who is not shooting, or after the line is made safe.')],
      ['qual', 'Scores and "qualified" status',
        p('Times, scores, goals and "qualified" badges are calculated from the standards and settings an organization or administrator enters, and from data entered by people, imported from other software, or read from photos. They may contain errors. They are not a certification, license, endorsement or statement of competence by C6, and must not be relied on as proof that anyone is fit or permitted to carry or use a firearm, or to serve on a safety or security team.')],
      ['legal', 'Not legal advice',
        p('Permit expiration reminders and any references to concealed weapons permits, use of force or security team practices are general information only. They are not legal advice, may be incomplete or out of date, and do not replace your own responsibility to know and follow the laws that apply to you. Laws differ by state and change over time. Consult a qualified attorney about your situation, and confirm permit status with the issuing authority.')],
      ['org', 'Organizations and security teams',
        p('Whether and how an organization, church or business runs a safety or security team is its own decision. Organizations should consult their own legal counsel and insurance carrier about policies, training standards, licensing and liability. Use of this app does not create any insurance coverage or shift any responsibility to C6.')],
      ['emergency', 'Not for emergencies',
        p('The app is not monitored and is not a way to report or respond to an emergency. In an emergency, call 911.')],
      ['terms', 'Part of the Terms of Use',
        p('This disclaimer is part of the ', link('#/terms', 'Terms of Use'), ', including its assumption of risk, no-warranty, limitation of liability and indemnification sections.')],
    ],
  });
}

/** Site-wide footer: who runs the app, and the legal links. */
export function siteFooter() {
  return h('footer', { class: 'site-foot noprint' },
    h('p', null, `${APP} is developed and operated by `, h('a', { href: COMPANY_URL, rel: 'noopener', target: '_blank' }, COMPANY), '.'),
    h('nav', { 'aria-label': 'Legal' }, link('#/privacy', 'Privacy Policy'), link('#/terms', 'Terms of Use'), link('#/disclaimer', 'Safety Disclaimer'), h('a', { href: COMPANY_URL + '/support/', rel: 'noopener', target: '_blank' }, 'Support')),
    h('p', { class: 'small' }, `© ${new Date().getFullYear()} ${COMPANY}. All rights reserved. Not legal advice; see the Safety Disclaimer.`));
}
