# Storyteller's Grimoire

A phone-sized web app for the person running an in-person social deduction game night.

- Enter 5 to 15 player names in seating order and deal secret characters at random.
- Pick a game style (short, standard or long; simple or murky) to tilt which characters get dealt.
- Hand the phone round so each player sees only their own character.
- Follow a step-by-step night walk-through that shows the true answer for every piece of information and warns you when a player is drunk or poisoned.
- Track the town on a round token view, and run nominations, votes and executions by day.
- Tap any character name for a reminder of what it does.
- For 5 or 6 players, switch on "big-game feel": three explained house rules that make a small table play more like a full one.
- Look ahead at the whole night, or the next one, without leaving the step you are on.
- Make a 1920x1080 picture of tonight's characters, with decoys mixed in, to put on a TV.

## Using it

It is a plain static site: `index.html` plus a few scripts, no build step and no server.

To put it on a public address with GitHub Pages: repository **Settings → Pages → Deploy from a branch → `main` / root → Save**. A minute later it is live at `https://<your-username>.github.io/<repository-name>/`.

On an iPhone, open that address in Safari and choose **Share → Add to Home Screen**. It then opens full screen like an app, keeps working without a signal, and saves the game on the phone as you go.

## Files

| File | What it holds |
| --- | --- |
| `data.js` | Characters, player-count table and night order |
| `engine.js` | The rules: dealing, deaths, poison, votes, win checks |
| `sheet.js` | Draws the TV reference picture |
| `app.js` | The screens |
| `style.css` | The look |
| `sw.js` | Offline copy |
| `test/` | Rule tests and full-game browser tests (`node test/engine.test.js`; the others need Playwright) |

## Credits

An unofficial, fan-made helper for running Blood on the Clocktower in person. It is not made or endorsed by The Pandemonium Institute, who own the game, its character names and its ability text. You still need the game itself to play. The Plague Carrier and Saboteur are optional house characters written for this app.
