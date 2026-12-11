// Public pages: the home page (what it is, how to use it) and pricing. Everything else needs a sign-in.
import { h } from '../util.js';
import { state } from '../main.js';

// ---- Pricing: edit here. Plan keys match the plans in Admin > Billing (src/billing.js).
// PRICES_FINAL=false shows a "sample prices" note on the page until real prices are set.
const PRICES_FINAL = false;
const PLANS = [
  { key: 'free', name: 'Starter', price: '$0', per: 'for now', people: 'Up to 25 people', blurb: 'For a small team getting organized.', cta: 'Get started',
    features: ['Range Entry on any tablet or phone', 'Team Board and personal score pages', 'Class schedule and check-in', 'Roster and PractiScore import'] },
  { key: 'church', name: 'Team', price: '$0', per: 'for now', people: 'Up to 100 people', blurb: 'For an established safety team with regular range days.', cta: 'Get started', featured: true,
    features: ['Everything in Starter', 'Team goals and progress tracking', 'Permit (CWP) expiration alerts', 'Your logo on every page'] },
  { key: 'unlimited', name: 'Program', price: '$0', per: 'for now', people: 'Unlimited people', blurb: 'For a program that trains several organizations or sites.', cta: 'Get started',
    features: ['Everything in Team', 'Multiple organizations or sites', 'Range officers and program admins', 'Priority help getting set up'] },
];

const cta = (label, href, secondary) => h('a', { class: 'btn' + (secondary ? ' secondary' : ''), href }, label);
const signedIn = () => !!state.me;

export function homePage(el) {
  // A function, not one element: the same node appended twice would just move to the second spot.
  const start = () => (signedIn() ? cta('Open the app', '#/' + (state.me.roles.participant ? 'me' : 'board')) : cta('Create a free account', '#/signup'));
  el.append(h('div', { class: 'mk' },
    h('section', { class: 'mk-hero art' },
      h('p', { class: 'mk-kicker' }, 'For instructors, businesses and safety teams'),
      h('h1', null, 'Run range day without the clipboard.'),
      h('p', { class: 'mk-lead' }, 'Schedule classes, check shooters in, score every run on a tablet, and keep sessions, scores and renewals easy to find. Built for the instructors who run these courses and the businesses, agencies, churches and teams who send people to them.'),
      h('div', { class: 'row mk-ctas' }, start(), cta('See pricing', '#/pricing', true), !signedIn() && cta('Sign in', '#/login', true))),

    h('section', null, h('h2', null, 'How it works'),
      h('ol', { class: 'mk-steps' },
        step('Set up your sessions', 'Instructors create a training session and add the organizations and individuals taking it. Each organization brings its roster with a join code or a spreadsheet import, and every person gets their own login.'),
        step('Schedule classes', 'Put your range nights on the calendar, like every Tuesday from 6 to 8 PM. On class day, shooters tap “I’m coming”, and they check in when they arrive.'),
        step('Score on the line', 'The range officer works from a tablet: today’s class list in shooting order, big buttons for the course, raw time, procedurals and points down. The final score works itself out. No Wi-Fi? Scores are saved and sync later.'),
        step('Watch everyone improve', 'Each shooter sees their best times, history and goals. Leaders see the whole team: who has qualified, who is close, and whose permit expires soon. Match results from PractiScore import in a few clicks.'))),

    h('section', null, h('h2', null, 'Something for everyone on the team'),
      h('div', { class: 'mk-grid' },
        role('Instructors', ['Your own sessions, with every organization and shooter in them', 'Classes, staff and range officers you choose', 'One board for everyone in the session, or one organization at a time']),
        role('Shooters', ['Your own training history and what’s due next', 'Your best score on every course', 'Personal and team goals', 'Sign up and check in for class from your phone']),
        role('Team leaders', ['Your team’s scoreboard, ready to print or export', 'Roster, join code and co-leaders', 'Class schedule and attendance', 'Your logo on every page']),
        role('Range officers', ['Today’s check-ins, in shooting order', 'Sort by sign-up, team, last name or course', 'Fast tablet scoring that works offline']),
        role('Program admins', ['What’s on file, what needs updating and who needs a follow-up', 'Several instructors and organizations in one place', 'Courses and qualification standards you set', 'Roster, PractiScore and results imports', 'Activity log and user feedback']))),

    h('section', { class: 'mk-band' }, h('h2', null, 'Private by default'),
      h('p', null, 'Scores are only visible to your own program. Permit expiration dates are only seen by the person, their team leaders and program admins. You can export your data at any time.')),

    h('section', { class: 'mk-final' }, h('h2', null, 'Ready for your next range day?'),
      h('p', { class: 'muted' }, 'Set up takes about ten minutes. Start free with up to 25 people.'),
      h('div', { class: 'row mk-ctas', style: 'justify-content:center' }, start(), cta('See pricing', '#/pricing', true)))));
}

function step(title, text) { return h('li', null, h('h3', null, title), h('p', null, text)); }
function role(title, points) { return h('div', { class: 'card' }, h('h3', null, title), h('ul', null, points.map((p) => h('li', null, p)))); }

export function pricingPage(el) {
  el.append(h('div', { class: 'mk' },
    h('section', { class: 'mk-hero', style: 'text-align:center' },
      h('h1', null, 'Simple pricing for every team'),
      h('p', { class: 'mk-lead', style: 'margin:0 auto' }, 'One price per team, not per shooter. Everyone on your roster gets their own login at no extra cost.'),
      !PRICES_FINAL && h('p', { class: 'notice', style: 'display:inline-block;margin-top:1rem' }, 'Free while we are getting started. Pricing will be announced before anything changes.')),
    h('div', { class: 'mk-plans' }, PLANS.map((p) => h('div', { class: 'card mk-plan' + (p.featured ? ' featured' : '') },
      p.featured && h('span', { class: 'badge ok mk-pop' }, 'Most popular'),
      h('h2', null, p.name), h('p', { class: 'muted' }, p.blurb),
      h('div', { class: 'mk-price' }, h('b', null, p.price), h('span', { class: 'muted' }, ' ', p.per)),
      h('p', null, h('strong', null, p.people)),
      h('ul', null, p.features.map((f) => h('li', null, f))),
      cta(signedIn() ? 'Open the app' : p.cta, signedIn() ? '#/' : '#/signup', !p.featured)))),
    h('section', null, h('h2', null, 'Questions'),
      faq('What counts as a person?', 'Anyone on your roster: shooters, leaders and range officers. People who left can be taken off the roster, and their past scores are kept.'),
      faq('Do shooters have to pay?', 'No. The team pays one price, and every person on the roster gets a free login.'),
      faq('Who is it for?', 'Instructors who run firearms safety courses, and the organizations that send people to them: businesses, security teams, agencies, schools and churches all work the same way. Individuals can join free, with or without an organization.'),
      h('details', { class: 'mk-faq' }, h('summary', null, 'Can a shot timer send times straight in?'), h('p', null, 'Yes, with a Bluetooth timer and the free RangeLogix Timer app for Android phones and tablets and Amazon Fire tablets. ', h('a', { href: '/app' }, 'Get the app'), '. Timers that export a CSV work through Admin › Import too.')),
      faq('Can we leave and take our data?', 'Yes. Export the scoreboard to a spreadsheet at any time.'),
      faq('Who runs this?', 'The app is developed and operated by C6 Enterprises LLC in Greenville, South Carolina. See the Privacy Policy, Terms of Use and Safety Disclaimer linked at the bottom of every page.')),
    h('p', { class: 'muted small', style: 'text-align:center' }, 'Plans are subject to the ', h('a', { href: '#/terms' }, 'Terms of Use'), ' and ', h('a', { href: '#/privacy' }, 'Privacy Policy'), '.')));
}
function faq(q, a) { return h('details', { class: 'mk-faq' }, h('summary', null, q), h('p', null, a)); }
