/**
 * Rich categorized emoji dataset for the HAXCHAT chat composer.
 */

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '🫠', '😉', '😊', '😇',
      '🥰', '😍', '🤩', '😘', '😗', '☺️', '😚', '😙', '🥲', '😋', '😛', '😜', '🤪', '😝',
      '🤑', '🤗', '🤭', '🫢', '🫣', '🤫', '🤔', '🫡', '🤐', '🤨', '😐', '😑', '😶', '🫥',
      '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '🫨', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒',
      '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '😵‍💫', '🤯', '🤠', '🥳', '🥸', '😎',
      '🤓', '🧐', '😕', '🫤', '😟', '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺', '🥹', '😦',
      '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱',
      '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '☠️', '💩', '🤡', '👹', '👺', '👻', '👽',
      '👾', '🤖', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾',
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: '👍',
    emojis: [
      '👋', '🤚', '🖐️', '✋', '🖖', '🫱', '🫲', '🫳', '🫴', '👌', '🤌', '🤏', '✌️', '🤞',
      '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '🫵', '👍', '👎', '✊',
      '👊', '🤛', '🤜', '👏', '🙌', '🫶', '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪',
      '🦾', '🦵', '🦶', '👂', '🦻', '👃', '🧠', '👀', '👁️', '👅', '👄', '🫦', '💋', '🫂',
      '🙋', '🙆', '🙅', '🤷', '🤦', '🙇', '💃', '🕺', '🏃', '🚶', '🧍', '🧎', '🧘', '🎉',
    ],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '🩷', '🩵', '🩶', '💔', '❤️‍🔥',
      '❤️‍🩹', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '♥️', '💌', '💒', '🌹',
      '🌺', '🌸', '💐', '🌷', '🌻', '🌼', '✨', '💫', '⭐', '🌟', '🔥', '💥', '💯', '👑',
      '💎', '🎀', '🎊', '🎈', '🎁', '🥂', '🍾', '🫶', '🥰', '😘',
    ],
  },
  {
    id: 'animals',
    label: 'Nature',
    icon: '🐶',
    emojis: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨', '🐯', '🦁', '🐮', '🐷',
      '🐸', '🐵', '🙈', '🙉', '🙊', '🐒', '🐔', '🐧', '🐦', '🐤', '🦆', '🦅', '🦉', '🦇',
      '🐺', '🐗', '🐴', '🦄', '🐝', '🪱', '🐛', '🦋', '🐌', '🐞', '🐜', '🐢', '🐍', '🦎',
      '🦖', '🦕', '🐙', '🦑', '🦐', '🦞', '🦀', '🐬', '🐳', '🦈', '🐊', '🐅', '🐆', '🦓',
      '🦍', '🐘', '🦒', '🌵', '🎄', '🌲', '🌳', '🌴', '🌱', '🌿', '☘️', '🍀', '🍁', '🍂',
      '🌞', '🌝', '🌙', '⚡', '🌈', '☀️', '🌤️', '⛅', '🌧️', '❄️', '🌊', '🔥',
    ],
  },
  {
    id: 'food',
    label: 'Food',
    icon: '🍕',
    emojis: [
      '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍈', '🍒', '🍑', '🥭', '🍍',
      '🥥', '🥝', '🍅', '🥑', '🥦', '🥬', '🥒', '🌶️', '🌽', '🥕', '🧄', '🧅', '🥔', '🥐',
      '🥯', '🍞', '🥖', '🧀', '🥚', '🍳', '🥞', '🧇', '🥓', '🍗', '🍖', '🌭', '🍔', '🍟',
      '🍕', '🥪', '🌮', '🌯', '🥗', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🥟',
      '🍤', '🍙', '🍚', '🍘', '🍨', '🍧', '🍦', '🧁', '🍰', '🎂', '🍮', '🍭', '🍬', '🍫',
      '🍿', '🍩', '🍪', '☕', '🍵', '🧋', '🥤', '🧃', '🍺', '🍻', '🥂', '🍷', '🍹', '🍸',
    ],
  },
  {
    id: 'travel',
    label: 'Travel',
    icon: '🚀',
    emojis: [
      '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐', '🚚', '🚛', '🚜', '🛵',
      '🏍️', '🚲', '🛴', '🚨', '🚔', '🚍', '🚆', '🚇', '🚊', '✈️', '🛫', '🛬', '🚀', '🛸',
      '🚁', '⛵', '🚤', '🛳️', '⚓', '⛽', '🚦', '🗺️', '📍', '🧭', '🏠', '🏡', '🏢', '🏫',
      '🏥', '🏦', '🏨', '🏪', '🏰', '🗽', '🗼', '🏖️', '🏝️', '🏜️', '🌋', '⛰️', '🏕️', '🌍',
    ],
  },
  {
    id: 'objects',
    label: 'Objects',
    icon: '🎮',
    emojis: [
      '⌚', '📱', '📲', '💻', '⌨️', '🖥️', '🖨️', '🖱️', '🕹️', '📷', '📸', '📹', '🎥', '📞',
      '☎️', '📟', '📺', '📻', '🎙️', '🎚️', '🎧', '🎤', '🎵', '🎶',
      '🎸', '🎹', '🥁', '🎮', '🎲', '🎯', '🏆', '🥇', '🥈', '🥉', '⚽', '🏀', '🏈', '⚾',
      '🎾', '🏐', '🏏', '🏸', '🥊', '🏋️', '📚', '📖', '📝', '✏️', '🖊️', '📎', '📌', '🔑',
      '🗝️', '🔒', '🔓', '🛡️', '💡', '🔦', '🔋', '🔌', '💰', '💳', '💸', '🎁', '📦', '⏰',
    ],
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: '✅',
    emojis: [
      '✅', '☑️', '✔️', '❌', '❎', '➕', '➖', '➗', '✖️', '♾️', '❗', '❓', '❕', '❔',
      '‼️', '⁉️', '💯', '⚠️', '🚫', '⛔', '📵', '🔕', '🔔', '🔊', '🔇', '📣', '💬', '💭',
      '🗯️', '♻️', '🔰', '⚡', '🔥', '✨', '🌟', '💫', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣',
      '⚫', '⚪', '🔶', '🔷', '▶️', '⏸️', '⏹️', '⏭️', '⏮️', '🔁', '🔀', '🆕', '🆙', '🆒',
      '🆗', '🆘', 'ℹ️', '©️', '®️', '™️', '🇮🇳', '🇺🇸', '🇬🇧', '🇨🇦', '🇦🇺', '🇩🇪', '🇫🇷', '🇯🇵',
    ],
  },
];

export const ALL_EMOJIS: string[] = Array.from(
  new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis)),
);

/** Quick keyword map for emoji search filtering */
export const EMOJI_KEYWORDS: Record<string, string> = {
  '😀': 'smile happy grin',
  '😂': 'laugh cry lol funny',
  '🤣': 'rofl laugh funny',
  '😍': 'love heart eyes',
  '🥰': 'love cute blush',
  '😘': 'kiss love',
  '😎': 'cool sunglasses',
  '🤩': 'star wow excited',
  '🥳': 'party celebrate birthday',
  '😢': 'sad cry tear',
  '😭': 'cry sob sad',
  '😡': 'angry mad rage',
  '🤬': 'angry curse mad',
  '🤔': 'think hmm',
  '🙏': 'pray please thanks namaste',
  '👍': 'thumbs up yes ok good like',
  '👎': 'thumbs down no bad',
  '👌': 'ok nice perfect',
  '✌️': 'peace victory',
  '🤝': 'handshake deal',
  '👏': 'clap applause bravo',
  '💪': 'strong muscle gym',
  '🔥': 'fire hot lit',
  '❤️': 'heart love red',
  '💔': 'broken heart sad',
  '💯': 'hundred 100 perfect',
  '🎉': 'party tada celebrate',
  '🚀': 'rocket launch fast',
  '✅': 'check done yes ok',
  '❌': 'no wrong cancel',
  '📍': 'location pin map',
  '📞': 'call phone',
  '🎥': 'video camera',
  '🔒': 'lock secure privacy',
  '💡': 'idea light',
  '⚡': 'lightning fast flash',
  '👑': 'crown king queen',
  '🍕': 'pizza food',
  '☕': 'coffee tea chai',
  '🇮🇳': 'india flag',
};

/** Built-in animated-style sticker/GIF mood cards users can send instantly OR upload their own GIF */
export interface QuickGifCard {
  id: string;
  label: string;
  emoji: string;
  gradient: string;
  caption: string;
}

export const QUICK_GIF_CARDS: QuickGifCard[] = [
  { id: 'gif_hi', label: 'HELLO!', emoji: '👋', gradient: 'from-emerald-500 to-cyan-500', caption: 'Hey there! 👋' },
  { id: 'gif_lol', label: 'HAHA!', emoji: '🤣', gradient: 'from-amber-400 to-orange-500', caption: 'That made me laugh! 🤣' },
  { id: 'gif_love', label: 'LOVE IT', emoji: '❤️', gradient: 'from-rose-500 to-pink-500', caption: 'Love this! ❤️' },
  { id: 'gif_fire', label: 'FIRE!', emoji: '🔥', gradient: 'from-orange-500 to-red-600', caption: 'Absolutely fire! 🔥' },
  { id: 'gif_ok', label: 'GOT IT', emoji: '👍', gradient: 'from-green-500 to-emerald-600', caption: 'Got it, thanks! 👍' },
  { id: 'gif_party', label: 'CHEERS!', emoji: '🎉', gradient: 'from-violet-500 to-fuchsia-500', caption: 'Let’s celebrate! 🎉' },
  { id: 'gif_wow', label: 'WOW!', emoji: '🤩', gradient: 'from-sky-500 to-indigo-500', caption: 'Whoa, amazing! 🤩' },
  { id: 'gif_thanks', label: 'THANKS', emoji: '🙏', gradient: 'from-teal-500 to-emerald-500', caption: 'Thank you so much! 🙏' },
];
