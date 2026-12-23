// A made-up catalogue in the same shape as the real one, so tests never depend on the network
// and never carry anyone else's character text. Every character here is invented for testing.
const roles = [
  { id: 'lamplighter', name: 'Lamplighter', team: 'townsfolk', edition: 'test', ability: 'Each night, choose a player: you learn if they woke tonight.', reminders: ['Lit'], setup: false, firstNightReminder: 'They point at a player. Nod or shake your head. :reminder:', otherNightReminder: 'Same again.' },
  { id: 'bell_ringer', name: 'Bell Ringer', team: 'townsfolk', edition: 'test', ability: 'On your first night, you learn one player who is not the Demon.', reminders: [], setup: false, firstNightReminder: 'Point to a player who is not the Demon.' },
  { id: 'ratcatcher', name: 'Ratcatcher', team: 'outsider', edition: 'test', ability: 'When you die, one player is drunk tomorrow.', reminders: ['Drunk tomorrow'], setup: false },
  { id: 'cutpurse', name: 'Cutpurse', team: 'minion', edition: 'test', ability: 'Each night*, choose a dead player: they lose their vote. [+1 Outsider]', reminders: ['Robbed'], setup: true, otherNightReminder: 'They point at a dead player.' },
  { id: 'marsh_king', name: 'Marsh King', team: 'demon', edition: 'test', ability: 'Each night*, choose a player: they die. [The town is odd]', reminders: ['Dead'], remindersGlobal: ['Sunk'], setup: true, otherNightReminder: 'They point at a player. That player dies.' },
  { id: 'wanderer', name: 'Wanderer', team: 'traveller', edition: 'test', ability: 'You come and go.', reminders: [], setup: false },
  { id: 'imp', name: 'Imp', team: 'demon', edition: 'test', ability: 'A stand-in entry that shares an id with a built-in character.', reminders: [], setup: false },
  { id: 'bad<script>', name: '<img src=x onerror=alert(1)>', team: 'townsfolk', edition: 'test', ability: 'Markup in a name must show as plain text. <b>bold</b> & "quotes"', reminders: ['<i>x</i>'], setup: false }
];
const nightsheet = {
  firstNight: ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'lamplighter', 'empath', 'bell_ringer', 'dawn'],
  otherNight: ['dusk', 'poisoner', 'cutpurse', 'imp', 'marsh_king', 'lamplighter', 'empath', 'dawn']
};
// Invented pair rulings, in the same shape as the real file.
const jinxes = [
  { id: 'lamplighter', jinx: [{ id: 'marsh_king', reason: 'If the Marsh King is in play, the Lamplighter learns nothing on the first night.' }, { id: 'imp', reason: 'The Imp cannot choose the Lamplighter on a night the lamp is lit.' }] },
  { id: 'marsh_king', jinx: [{ id: 'lamplighter', reason: 'A duplicate of the first pair, listed from the other side.' }, { id: 'wanderer', reason: 'Involves a type the app does not run.' }] }
];
async function install(page, opts = {}) {
  await page.route(/botc-release|release\.botc\.app/, async (route) => {
    if (opts.fail && opts.fail()) return route.abort();
    const url = route.request().url();
    const body = /roles\.json/.test(url) ? roles : /nightsheet\.json/.test(url) ? nightsheet : /jinxes\.json/.test(url) ? jinxes : null;
    if (!body) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
}
module.exports = { roles, nightsheet, jinxes, install };
