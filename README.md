# Storyteller's Grimoire

A phone-sized web app for the person running an in-person social deduction game night.

- Enter 5 to 15 player names in seating order and deal secret characters at random.
- Pick a game style (short, standard or long; simple or murky) to tilt which characters get dealt.
- Hand the phone round so each player sees only their own character.
- Follow a step-by-step night walk-through that shows the true answer for every piece of information and warns you when a player is drunk or poisoned.
- Track the town on a round token view, and run nominations, votes and executions by day.
- Tap any character name for a reminder of what it does.
- Add characters three ways: search online, paste a script file, or write your own.
- Keeps a record of what you showed each player, and reminds you of it the next night.
- Warns at dawn if a step was skipped, such as a Demon who never chose.
- Seat players from a typed or pasted list; names from earlier games are suggested.
- Text size, past games, and a result you can copy to share.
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
| `catalog.js` | Looks characters up online when you search, and reads pasted script files |
| `sheet.js` | Draws the TV reference picture |
| `app.js` | The screens |
| `style.css` | The look |
| `sw.js` | Offline copy |
| `test/` | Rule tests, scripted screen tests, full random games and a random-tapping stress test |

## Adding characters

On the Script tab, **Add characters** offers:

- **Search online.** Type a name or what an ability does. Characters are looked up live from the game publisher's public files for tool makers; none of that text is stored in this repository. Each one you add is saved on your device, takes its proper place in the night order, and brings its reminder tokens with it.
- **Paste a script.** Paste a script file (a JSON list of character names). You can add to your script or make it exactly that list.
- **Write your own.** Name, type, ability, when it wakes, and any reminders to offer.

The app runs the 21 built-in characters in full. Added characters get a night step that shows their ability with quick buttons to mark a death or place a reminder; you decide what the ability does. A few change the setup in ways the app cannot apply by itself, and the deal screen says so when one is in play. Travellers and Fabled are not supported.

Online search needs the app's own web address. It cannot run inside Claude, which blocks pages from reaching other sites.

## Checking for bugs

```bash
node test/engine.test.js
```

```bash
node test/scenarios.js
```

```bash
GAMES=44 node test/play.js
```

```bash
RUNS=40 STEPS=1500 node test/monkey.js
```

```bash
OLD=/path/to/earlier/versions node test/upgrade.js
```

The first needs only Node. The others need Playwright with Chromium. `play.js` plays whole games through the real screens and flags any character shown that is not on the game's list. `monkey.js` taps at random on every screen and checks after each tap that nothing broke. `upgrade.js` opens saves made by earlier versions (one folder per version under `OLD`) and deliberately damaged saves, and checks the app still starts and plays.

If something goes wrong during a real game, the app puts the last step back and logs the fault. **Menu → Report a problem** gives a report to copy.

## Credits

An unofficial, fan-made helper for running Blood on the Clocktower in person. It is not made or endorsed by The Pandemonium Institute, who own the game, its character names and its ability text. Characters found through online search come from their published tool-maker resources and are used under their [community created content policy](https://bloodontheclocktower.com/pages/community-created-content-policy). You still need the game itself to play. The Plague Carrier and Saboteur are optional house characters written for this app.
