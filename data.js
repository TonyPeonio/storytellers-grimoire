/* Character data for the storyteller companion.
   The 21 script characters and their ability lines come from the owner's own reference sheet.
   The two "house" characters are original optional extras written for this app. */
(function (root) {
  'use strict';

  var TEAMS = {
    townsfolk: { name: 'Townsfolk', align: 'good', plural: 'Townsfolk' },
    outsider: { name: 'Outsider', align: 'good', plural: 'Outsiders' },
    minion: { name: 'Minion', align: 'evil', plural: 'Minions' },
    demon: { name: 'Demon', align: 'evil', plural: 'Demons' }
  };

  var CHARACTERS = [
    // ---------- Townsfolk ----------
    { id: 'oracle', name: 'Oracle', team: 'townsfolk', icon: '💀',
      ability: 'Each night*, you learn how many dead players are evil.' },
    { id: 'undertaker', name: 'Undertaker', team: 'townsfolk', icon: '⚰️',
      ability: 'Each night*, you learn which character died by execution today.' },
    { id: 'artist', name: 'Artist', team: 'townsfolk', icon: '🎨',
      ability: 'Once per game, during the day, privately ask the Storyteller any yes/no question.' },
    { id: 'fortuneteller', name: 'Fortune Teller', team: 'townsfolk', icon: '🔮',
      ability: 'Each night, choose 2 players: you learn if either is a Demon. There is a good player that registers as a Demon to you.' },
    { id: 'empath', name: 'Empath', team: 'townsfolk', icon: '🫶',
      ability: 'Each night, you learn how many of your 2 alive neighbors are evil.' },
    { id: 'slayer', name: 'Slayer', team: 'townsfolk', icon: '🏹',
      ability: 'Once per game, during the day, publicly choose a player: if they are the Demon, they die.' },
    { id: 'dreamer', name: 'Dreamer', team: 'townsfolk', icon: '🌙',
      ability: 'Each night, choose a player (not yourself): you learn 1 good & 1 evil character, 1 of which is correct.' },
    { id: 'ravenkeeper', name: 'Ravenkeeper', team: 'townsfolk', icon: '🪶',
      ability: 'If you die at night, you are woken to choose a player: you learn their character.' },
    { id: 'seamstress', name: 'Seamstress', team: 'townsfolk', icon: '🧵',
      ability: 'Once per game, at night, choose 2 players (not yourself): you learn if they are the same alignment.' },
    { id: 'nun', name: 'Nun', team: 'townsfolk', icon: '📿',
      ability: 'Each night*, choose a player (not yourself): they are safe from the Demon tonight. The 1st time you are nominated, if the nominator is a Townsfolk, they are executed.' },
    { id: 'soldier', name: 'Soldier', team: 'townsfolk', icon: '🛡️',
      ability: 'You are safe from the Demon.' },
    { id: 'mayor', name: 'Mayor', team: 'townsfolk', icon: '🎖️',
      ability: 'If only 3 players live & no execution occurs, your team wins. If you die at night, another player might die instead.' },

    // ---------- Outsiders ----------
    { id: 'recluse', name: 'Recluse', team: 'outsider', icon: '🏚️',
      ability: 'You might register as evil & as a Minion or Demon, even if dead.' },
    { id: 'drunk', name: 'Drunk', team: 'outsider', icon: '🍺',
      ability: 'You do not know you are the Drunk. You think you are a Townsfolk character, but you are not.' },
    { id: 'saint', name: 'Saint', team: 'outsider', icon: '🕊️',
      ability: 'If you die by execution, your team loses.' },

    // ---------- Minions ----------
    { id: 'poisoner', name: 'Poisoner', team: 'minion', icon: '🧪',
      ability: 'Each night, choose a player: they are poisoned tonight and tomorrow day.' },
    { id: 'scarletwoman', name: 'Scarlet Woman', team: 'minion', icon: '🌹',
      ability: 'If there are 5 or more players alive & the Demon dies, you become the Demon.' },
    { id: 'witch', name: 'Witch', team: 'minion', icon: '🧹',
      ability: 'Each night, choose a player: if they nominate tomorrow, they die. If just 3 players live, you lose this ability.' },

    // ---------- Demons ----------
    { id: 'imp', name: 'Imp', team: 'demon', icon: '😈',
      ability: 'Each night*, choose a player: they die. If you kill yourself this way, a Minion becomes the Imp.' },
    { id: 'nodashii', name: 'No Dashii', team: 'demon', icon: '🐙',
      ability: 'Each night*, choose a player: they die. Your 2 Townsfolk neighbors are poisoned.' },
    { id: 'fanggu', name: 'Fang Gu', team: 'demon', icon: '🐉', outsiderMod: 1,
      ability: 'Each night*, choose a player: they die. The 1st Outsider this kills becomes an evil Fang Gu & you die instead. [+1 Outsider]' },

    // ---------- Optional house characters (original to this app, off by default) ----------
    { id: 'plaguecarrier', name: 'Plague Carrier', team: 'outsider', icon: '🐀', house: true,
      ability: 'When you die, your 2 alive neighbors are poisoned for the next night and day.' },
    { id: 'saboteur', name: 'Saboteur', team: 'minion', icon: '🧨', house: true,
      ability: 'The 1st time the Demon would die by execution, you die instead and the Demon lives.' }
  ];

  /* Characters per team for each player count: [townsfolk, outsiders, minions, demons] */
  var DIST = {
    5: [3, 0, 1, 1], 6: [3, 1, 1, 1], 7: [5, 0, 1, 1], 8: [5, 1, 1, 1], 9: [5, 2, 1, 1],
    10: [7, 0, 2, 1], 11: [7, 1, 2, 1], 12: [7, 2, 2, 1], 13: [9, 0, 3, 1], 14: [9, 1, 3, 1], 15: [9, 2, 3, 1]
  };

  /* Night order. Ids that are not characters are structural steps. Custom characters are spliced in
     at "custom-early" (before the Demon acts) and "custom-late" (after the Demon acts). */
  var FIRST_NIGHT = ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'witch', 'custom-early',
    'empath', 'fortuneteller', 'dreamer', 'seamstress', 'custom-late', 'dawn'];
  var OTHER_NIGHTS = ['dusk', 'poisoner', 'nun', 'witch', 'custom-early', 'told-pre',
    'imp', 'fanggu', 'nodashii', 'told-post', 'ravenkeeper', 'empath', 'fortuneteller',
    'undertaker', 'dreamer', 'oracle', 'seamstress', 'custom-late', 'dawn'];

  var DEFAULT_NAMES = ['Ada', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Greta', 'Hugo',
    'Ines', 'Jude', 'Kit', 'Lena', 'Milo', 'Nell', 'Otto'];

  var DATA = { TEAMS: TEAMS, CHARACTERS: CHARACTERS, DIST: DIST, FIRST_NIGHT: FIRST_NIGHT,
    OTHER_NIGHTS: OTHER_NIGHTS, DEFAULT_NAMES: DEFAULT_NAMES, MIN_PLAYERS: 5, MAX_PLAYERS: 15 };

  if (typeof module !== 'undefined' && module.exports) module.exports = DATA;
  root.CT_DATA = DATA;
})(typeof window !== 'undefined' ? window : globalThis);
