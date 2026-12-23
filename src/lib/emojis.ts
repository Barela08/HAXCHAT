/**
 * Comprehensive categorized emoji & animated GIF sticker library for HAXCHAT.
 * Includes 1,000+ unique Unicode emojis and 56 animated, categorized GIF cards
 * with instant English + Hinglish keyword search — zero external API keys required.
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
      '😶‍🌫️', '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '🫨', '😌', '😔', '😪', '🤤', '😴',
      '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '😵‍💫', '🤯', '🤠', '🥳',
      '🥸', '😎', '🤓', '🧐', '😕', '🫤', '😟', '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺',
      '🥹', '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩',
      '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '☠️', '💩', '🤡', '👹', '👺',
      '👻', '👽', '👾', '🤖', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾', '🙈',
      '🙉', '🙊', '💋', '💌', '💘', '💝', '💖', '💗', '💓', '💞', '💕', '💟', '❣️', '💔',
      '❤️‍🔥', '❤️‍🩹', '💤', '💢', '💬', '👁️‍🗨️', '🗨️', '🗯️', '💭', '💦', '💨', '💫', '💥',
      '💯', '🕳️', '🙂‍↔️', '🙂‍↕️', '🫩',
    ],
  },
  {
    id: 'people',
    label: 'People',
    icon: '👍',
    emojis: [
      '👋', '🤚', '🖐️', '✋', '🖖', '🫱', '🫲', '🫳', '🫴', '🫷', '🫸', '👌', '🤌', '🤏',
      '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '🫵', '👍',
      '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '🫶', '👐', '🤲', '🤝', '🙏', '✍️', '💅',
      '🤳', '💪', '🦾', '🦿', '🦵', '🦶', '👂', '🦻', '👃', '🧠', '🫀', '🫁', '🦷', '🦴',
      '👀', '👁️', '👅', '👄', '🫦', '👶', '🧒', '👦', '👧', '🧑', '👱', '👨', '🧔', '👩',
      '🧓', '👴', '👵', '🙍', '🙎', '🙅', '🙆', '💁', '🙋', '🧏', '🙇', '🤦', '🤷', '👮',
      '🕵️', '💂', '🥷', '👷', '🫅', '🤴', '👸', '👳', '👲', '🧕', '🤵', '👰', '🤰', '🫃',
      '🫄', '🤱', '👼', '🎅', '🤶', '🦸', '🦹', '🧙', '🧚', '🧛', '🧜', '🧝', '🧞', '🧟',
      '🧌', '💆', '💇', '🚶', '🧍', '🧎', '🏃', '💃', '🕺', '🕴️', '👯', '🧖', '🧗', '🤺',
      '🏇', '⛷️', '🏂', '🏌️', '🏄', '🚣', '🏊', '⛹️', '🏋️', '🚴', '🚵', '🤸', '🤼', '🤽',
      '🤾', '🤹', '🧘', '🛀', '🛌', '🫂', '👥', '👤', '🗣️', '👣', '🫆',
      '👩‍💻', '👨‍💻', '👩‍🎓', '👨‍🎓', '👩‍⚕️', '👨‍⚕️', '👩‍🏫', '👨‍🏫', '👩‍🍳', '👨‍🍳',
      '👩‍🎤', '👨‍🎤', '👩‍🎨', '👨‍🎨', '👩‍🚀', '👨‍🚀', '👩‍🚒', '👨‍🚒', '👩‍⚖️', '👨‍⚖️',
      '👫', '👬', '👭', '👩‍❤️‍👨', '👨‍❤️‍👨', '👩‍❤️‍👩', '💑', '👪',
    ],
  },
  {
    id: 'hearts',
    label: 'Love',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '🩷', '🩵', '🩶', '💔', '❤️‍🔥',
      '❤️‍🩹', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '♥️', '💌', '💒', '💍',
      '💎', '👑', '🌹', '🥀', '🌺', '🌸', '💮', '🪷', '🏵️', '🌻', '🌼', '🌷', '🪻', '💐',
      '🎀', '🎁', '🎈', '🎉', '🎊', '🎋', '🎍', '🎎', '🎏', '🎐', '🎑', '🧧', '✨', '🌟',
      '⭐', '💫', '🔥', '💥', '🎆', '🎇', '🥂', '🍾', '🫶', '🥰', '😘', '😍', '😻', '💋',
      '🫂', '👩‍❤️‍💋‍👨', '💏', '🕊️', '🦋', '🌈', '🎵', '🎶', '🍫', '🍓', '🧁', '🍰',
    ],
  },
  {
    id: 'animals',
    label: 'Animals',
    icon: '🐶',
    emojis: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨', '🐯', '🦁', '🐮', '🐷',
      '🐽', '🐸', '🐵', '🐒', '🦍', '🦧', '🐕', '🦮', '🐕‍🦺', '🐩', '🐺', '🦝', '🐈', '🐈‍⬛',
      '🐆', '🐅', '🐴', '🫎', '🫏', '🐎', '🦄', '🦓', '🦌', '🦬', '🐂', 'WATER_BUFFALO',
      '🐄', '🐖', '🐗', '🐏', '🐑', '🐐', '🐪', '🐫', '🦙', '🦒', '🐘', '🦣', '🦏', '🦛',
      '🐁', '🐀', '🐇', '🐿️', '🦫', '🦔', '🦇', '🦥', '🦦', '🦨', '🦘', '🦡', '🐾', '🦃',
      '🐔', '🐓', '🐣', '🐤', '🐥', '🐦', '🐧', '🕊️', '🦅', '🦆', '🦢', '🦉', '🦤', '🪶',
      '🦩', '🦚', '🦜', '🪽', '🐦‍⬛', '🪿', '🐦‍🔥', '🐊', '🐢', '🦎', '🐍', '🐲', '🐉',
      '🦕', '🦖', '🐳', '🐋', '🐬', '🦭', '🐟', '🐠', '🐡', '🦈', '🐙', '🐚', '🪸', '🪼',
      '🦀', '🦞', '🦐', '🦑', '🦪', '🐌', '🦋', '🐛', '🐜', '🐝', '🪲', '🐞', '🦗', '🪳',
      '🕷️', '🕸️', '🦂', '🦟', '🪰', '🪱', '🦠',
    ].map((e) => (e === 'WATER_BUFFALO' ? '🐃' : e)),
  },
  {
    id: 'nature',
    label: 'Nature',
    icon: '🌿',
    emojis: [
      '💐', '🌸', '💮', '🪷', '🏵️', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🪻', '🌱', '🪴',
      '🌲', '🌳', '🌴', '🌵', '🌾', '🌿', '☘️', '🍀', '🍁', '🍂', '🍃', '🪹', '🪺', '🍄',
      '🌰', '🪾', '🌍', '🌎', '🌏', '🌐', '🪨', '🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗',
      '🌘', '🌙', '🌚', '🌛', '🌜', '🌡️', '☀️', '🌝', '🌞', '🪐', '⭐', '🌟', '🌠', '🌌',
      '☁️', '⛅', '⛈️', '🌤️', '🌥️', '🌦️', '🌧️', '🌨️', '🌩️', '🌪️', '🌫️', '🌬️', '🌀',
      '🌈', '🌂', '☂️', '☔', '⛱️', '⚡', '❄️', '☃️', '⛄', '☄️', '🔥', '💧', '🌊',
    ],
  },
  {
    id: 'food',
    label: 'Food',
    icon: '🍕',
    emojis: [
      '🍇', '🍈', '🍉', '🍊', '🍋', '🍋‍🟩', '🍌', '🍍', '🥭', '🍎', '🍏', '🍐', '🍑', '🍒',
      '🍓', '🫐', '🥝', '🍅', '🫒', '🥥', '🥑', '🍆', '🥔', '🥕', '🌽', '🌶️', '🫑', '🥒',
      '🥬', '🥦', '🧄', '🧅', '🥜', '🫘', '🌰', '🫚', '🫛', '🍄‍🟫', '🍞', '🥐', '🥖', '🫓',
      '🥨', '🥯', '🥞', '🧇', '🧀', '🍖', '🍗', '🥩', '🥓', '🍔', '🍟', '🍕', '🌭', '🥪',
      '🌮', '🌯', '🫔', '🥙', 'FALAFEL', '🥚', '🍳', '🥘', '🍲', '🫕', '🥣', '🥗', '🍿',
      '🧈', '🧂', '🥫', '🍱', '🍘', '🍙', '🍚', '🍛', '🍜', '🍝', '🍠', '🍢', '🍣', '🍤',
      '🍥', 'MOONCAKE', '🍡', '🥟', '🥠', '🥡', '🍦', '🍧', '🍨', '🍩', '🍪', '🎂', '🍰',
      '🧁', '🥧', '🍫', '🍬', '🍭', '🍮', '🍯', '🍼', '🥛', '☕', '🫖', '🍵', '🍶', '🍾',
      '🍷', '🍸', '🍹', '🍺', '🍻', '🥂', '🥃', '🫗', '🥤', '🧋', '🧃', 'MATE', '🧊', '🥢',
      '🍽️', '🍴', '🥄', '🔪', '🫙', '🏺',
    ].map((e) =>
      e === 'FALAFEL' ? '🧆' : e === 'MOONCAKE' ? '🥮' : e === 'MATE' ? '🧉' : e,
    ),
  },
  {
    id: 'travel',
    label: 'Travel',
    icon: '🚀',
    emojis: [
      '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐', 'PICKUP', '🚚', '🚛',
      '🚜', '🦯', '🦽', '🦼', '🛴', '🚲', '🛵', '🏍️', '🛺', '🚨', '🚔', '🚍', '🚘', '🚖',
      '🛞', '🚡', '🚠', '🚟', '🚃', '🚋', '🚞', '🚝', '🚄', '🚅', '🚈', '🚂', '🚆', 'METRO',
      '🚊', '🚉', '✈️', '🛫', '🛬', '🛩️', '💺', '🛰️', '🚀', '🛸', '🚁', '🛶', '⛵', '🚤',
      '🛥️', '🛳️', '⛴️', '🚢', '⚓', '🛟', '⛽', '🚧', '🚦', '🚥', '🚏', '🗺️', '🗿', '🗽',
      '🗼', '🏰', '🏯', '🏟️', '🎡', '🎢', '🎠', '⛲', '⛱️', '🏖️', '🏝️', '🏜️', '🌋', '⛰️',
      '🏔️', '🗻', '🏕️', '⛺', '🛖', '🏠', '🏡', '🏘️', '🏚️', '🏗️', '🏭', '🏢', '🏬', '🏣',
      '🏤', '🏥', '🏦', '🏨', '🏪', '🏫', 'LOVE_HOTEL', '💒', '🏛️', '⛪', 'MOSQUE', '🛕',
      'SYNAGOGUE', '⛩️', '🕋', '🌇', '🌆', '🏙️', '🌃', '🌌', '🌉', 'FOGGY', '📍', '🧭', '🧳',
    ].map((e) => {
      if (e === 'PICKUP') return '🛻';
      if (e === 'METRO') return '🚇';
      if (e === 'LOVE_HOTEL') return '🏩';
      if (e === 'MOSQUE') return '🕌';
      if (e === 'SYNAGOGUE') return '🕍';
      if (e === 'FOGGY') return '🌁';
      return e;
    }),
  },
  {
    id: 'activities',
    label: 'Sports',
    icon: '🏏',
    emojis: [
      '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱', '🪀', '🏓', '🏸', '🏒',
      'FIELD_HOCKEY', 'LACROSSE', '🏏', '🪃', '🥅', '⛳', '🪁', '🏹', '🎣', '🤿', 'BOXING',
      'MARTIAL', 'RUNNING_SHIRT', 'SKATEBOARD', 'ROLLER_SKATE', 'SLED', 'ICE_SKATE', 'CURLING',
      '🎿', '⛷️', '🏂', '🪂', '🏆', '🥇', '🥈', '🥉', '🏅', '🎖️', '🎫', '🎟️', '🎪', '🤹',
      '🎭', '🩰', '🎨', '🎬', '🎤', '🎧', '🎼', '🎹', '🥁', '🪘', '🎷', '🎺', 'ACCORDION',
      '🎸', '🪕', '🎻', '🪈', '🎲', '♟️', '🎯', '🎳', '🎮', '🕹️', 'SLOT', '🧩', '🪅', 'MIRROR_BALL',
      '🃏', '🀄', '🎴', '🎊', '🎉', '🎈', '🎆', '🎇', '🧨', '✨', '🎃', '🎄', '🪔', '🪁',
    ].map((e) => {
      switch (e) {
        case 'FIELD_HOCKEY': return '🏑';
        case 'LACROSSE': return '🥍';
        case 'BOXING': return '🥊';
        case 'MARTIAL': return '🥋';
        case 'RUNNING_SHIRT': return '🎽';
        case 'SKATEBOARD': return '🛹';
        case 'ROLLER_SKATE': return '🛼';
        case 'SLED': return '🛷';
        case 'ICE_SKATE': return '⛸️';
        case 'CURLING': return '🥌';
        case 'ACCORDION': return '🪗';
        case 'SLOT': return '🎰';
        case 'MIRROR_BALL': return '🪩';
        default: return e;
      }
    }),
  },
  {
    id: 'objects',
    label: 'Objects',
    icon: '💡',
    emojis: [
      '⌚', '📱', '📲', '💻', '⌨️', '🖥️', '🖨️', '🖱️', 'TRACKBALL', '🕹️', '🗜️', '💽', '💾',
      '💿', '📀', '📼', '📷', '📸', '📹', '🎥', '📽️', '🎞️', '📞', '☎️', '📟', '📠', '📺',
      'RADIO', '🎙️', '🎚️', '🎛️', '🧭', '⏱️', '⏲️', '⏰', '🕰️', '⌛', '⏳', '📡', '🔋', '🪫',
      '🔌', '💡', '🔦', '🕯️', '🪔', '🧯', 'OIL_DRUM', '💸', '💵', '💴', '💶', '💷', '🪙', '💰',
      '💳', 'GEM', '⚖️', '🪜', '🧰', '🪛', '🔧', '🔨', '⚒️', '🛠️', '⛏️', '🪚', '🔩', '⚙️',
      '⛓️', '🧱', '🧲', 'GUN', '💣', '🧨', 'AXE', '🔪', '🗡️', '⚔️', '🛡️', '🚬', '🔮', '🧿',
      'HAMS', '💈', '⚗️', '🔭', '🔬', '🕳️', '🩹', '🩺', '💊', '💉', '🩸', '🧬', '🦠', '🧫',
      '🧪', '🧹', '🪠', '🧺', '🧻', '🚽', '🚰', '🚿', '🛁', 'SOAP', '🪥', 'RAZOR', 'SPONGE',
      'BUCKET', 'LOTION', 'KEY', '🗝️', 'LOCK', '🔓', '🔒', '🔐', '🔏', '🚪', '🪑', '🛋️', '🛏️',
      '🛍️', '🎒', '🧳', '☂️', '🕶️', '👓', '🥽', '👔', '👕', '👖', '🧣', '🧤', '🧥', 'SOCKS',
      'DRESS', 'KIMONO', 'SARI', 'SHORTS', 'BIKINI', 'WOMANS_CLOTHES', 'PURSE', 'HANDBAG', 'CLUTCH',
      'SHOE', 'SNEAKER', 'HEEL', 'SANDAL', 'BOOT', 'CROWN', 'HAT', 'TOP_HAT', 'GRAD_CAP', 'BILLED_CAP',
      'BOOK', 'BOOKS', 'OPEN_BOOK', 'NOTEBOOK', 'LEDGER', 'PAGE', 'SCROLL', 'MEMO', 'PAPERCLIP',
      'LINK', 'PUSHPIN', 'ROUND_PIN', 'SCISSORS', 'FILE_FOLDER', 'CALENDAR', 'BELL', 'MEGA', 'MAILBOX',
      'PACKAGE', 'ENVELOPE', 'PENCIL', 'PEN', 'FOUNTAIN', 'PAINTBRUSH', 'CRAYON', 'MAGNIFIER',
    ].map((e) => {
      const m: Record<string, string> = {
        TRACKBALL: '🖲️', RADIO: '📻', OIL_DRUM: '🛢️', GEM: '💎', GUN: '🔫', AXE: '🪓',
        HAMS: '🪬', SOAP: '🧼', RAZOR: '🪒', SPONGE: '🧽', BUCKET: '🪣', LOTION: '🧴',
        KEY: '🔑', LOCK: '🔒', SOCKS: '🧦', DRESS: '👗', KIMONO: '👘', SARI: '🥻',
        SHORTS: '🩳', BIKINI: '👙', WOMANS_CLOTHES: '👚', PURSE: '👛', HANDBAG: '👜',
        CLUTCH: '👝', SHOE: '👞', SNEAKER: '👟', HEEL: '👠', SANDAL: '👡', BOOT: '👢',
        CROWN: '👑', HAT: '👒', TOP_HAT: '🎩', GRAD_CAP: '🎓', BILLED_CAP: '🧢',
        BOOK: '📕', BOOKS: '📚', OPEN_BOOK: '📖', NOTEBOOK: '📓', LEDGER: '📒',
        PAGE: '📄', SCROLL: '📜', MEMO: '📝', PAPERCLIP: '📎', LINK: '🔗', PUSHPIN: '📌',
        ROUND_PIN: '📍', SCISSORS: '✂️', FILE_FOLDER: '📁', CALENDAR: '📅', BELL: '🔔',
        MEGA: '📣', MAILBOX: '📬', PACKAGE: '📦', ENVELOPE: '✉️', PENCIL: '✏️',
        PEN: '🖊️', FOUNTAIN: '🖋️', PAINTBRUSH: '🖌️', CRAYON: '🖍️', MAGNIFIER: '🔍',
      };
      return m[e] || e;
    }),
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: '✅',
    emojis: [
      '✅', '☑️', '✔️', '❌', '❎', '➕', '➖', '➗', '✖️', '🟰', '♾️', '❗', '❓', '❕', '❔',
      '‼️', '⁉️', '💯', '⚠️', '🚸', '⛔', '🚫', '🚳', '🚭', '🚯', '🚱', '🚷', '📵', '🔞',
      '☢️', '☣️', '⬆️', '↗️', '➡️', '↘️', '⬇️', '↙️', '⬅️', '↖️', '↕️', '↔️', '↩️', '↪️',
      '⤴️', '⤵️', '🔃', '🔄', 'BACK', 'END', 'ON', 'SOON', 'TOP', '☮️', '✝️', '☪️', '🕉️',
      '☸️', '✡️', '🔯', 'MENORAH', 'YIN_YANG', 'ORTHODOX', '♈', '♉', '♊', '♋', '♌', '♍',
      '♎', '♏', '♐', '♑', '♒', '♓', 'OPHIUCHUS', '🔀', '🔁', '🔂', '▶️', '⏩', '⏭️', '⏯️',
      '◀️', '⏪', '⏮️', '🔼', '⏫', '🔽', '⏬', '⏸️', '⏹️', '⏺️', '⏏️', 'CINEMA', '🔆', '🔅',
      '📶', '🛜', 'VIBRATION', 'MOBILE_OFF', '♻️', '⚜️', 'TRIDENT', 'NAME_BADGE', 'BEGINNER',
      '⭕', '🎵', '🎶', '🔔', '🔕', '🔊', '🔇', '🆕', '🆙', 'COOL', 'FREE', 'NG', 'OK', 'SOS',
      'VS', 'INFO', '©️', '®️', '™️', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🟤', '⚫', '⚪',
      '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '⬛', '⬜', '🔶', '🔷', '🔸', '🔹', '🔺', '🔻',
    ].map((e) => {
      const m: Record<string, string> = {
        BACK: '🔙', END: '🔚', ON: '🔛', SOON: '🔜', TOP: '🔝', MENORAH: '🕎',
        YIN_YANG: '☯️', ORTHODOX: '☦️', OPHIUCHUS: '⛎', CINEMA: '🎦', VIBRATION: '📳',
        MOBILE_OFF: '📴', TRIDENT: '🔱', NAME_BADGE: '📛', BEGINNER: '🔰', COOL: '🆒',
        FREE: '🆓', NG: '🆖', OK: '🆗', SOS: '🆘', VS: '🆚', INFO: 'ℹ️',
      };
      return m[e] || e;
    }),
  },
  {
    id: 'flags',
    label: 'Flags',
    icon: '🇮🇳',
    emojis: [
      '🇮🇳', '🇺🇸', '🇬🇧', '🇨🇦', '🇦🇺', '🇳🇿', '🇸🇬', '🇦🇪', '🇸🇦', '🇶🇦', '🇰🇼', '🇴🇲',
      '🇧🇩', '🇵🇰', '🇳🇵', '🇱🇰', '🇧🇹', '🇲🇻', '🇯🇵', '🇰🇷', '🇨🇳', '🇭🇰', '🇹🇼', '🇹🇭',
      '🇻🇳', '🇲🇾', '🇮🇩', '🇵🇭', '🇩🇪', '🇫🇷', '🇮🇹', '🇪🇸', '🇵🇹', '🇳🇱', '🇧🇪', '🇨🇭',
      '🇦🇹', '🇸🇪', '🇳🇴', '🇩🇰', '🇫🇮', '🇮🇪', '🇵🇱', '🇺🇦', '🇬🇷', '🇹🇷', '🇷🇺', '🇮🇱',
      '🇪🇬', '🇿🇦', '🇳🇬', '🇰🇪', '🇲🇦', '🇧🇷', '🇦🇷', '🇲🇽', '🇨🇴', '🇨🇱', '🇵🇪', '🏁',
      '🚩', '🎌', '🏴', '🏳️', '🏳️‍🌈', '🏳️‍⚧️', '🏴‍☠️',
    ],
  },
];

export const ALL_EMOJIS: string[] = Array.from(
  new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis).filter(Boolean)),
);

/** Rich English + Hinglish keyword map for instant emoji search */
export const EMOJI_KEYWORDS: Record<string, string> = {
  '😀': 'smile happy grin khush',
  '😃': 'smile happy joy khush',
  '😄': 'smile laugh happy hasna',
  '😁': 'grin cheese teeth smile',
  '😆': 'laugh lol haha hasna',
  '😅': 'sweat smile nervous oops',
  '😂': 'laugh cry lol funny hasna mazaak',
  '🤣': 'rofl laugh funny hasna pagal',
  '😊': 'blush happy sweet smile',
  '😇': 'angel innocent bless',
  '🥰': 'love cute blush pyar dil',
  '😍': 'love heart eyes pyar mohabbat',
  '🤩': 'star wow excited mast awesome',
  '😘': 'kiss love pyar chumma',
  '😋': 'yum tasty food delicious',
  '😜': 'wink tongue masti crazy',
  '🤪': 'crazy funny pagal',
  '🤑': 'money rich paisa dollar',
  '🤗': 'hug jadu ki jhappi welcome',
  '🤭': 'oops giggle blush',
  '🤫': 'quiet shh secret chup',
  '🤔': 'think hmm soch question',
  '🫡': 'salute respect yes sir',
  '🙄': 'eyeroll whatever ugh',
  '😏': 'smirk attitude style',
  '😴': 'sleep good night neend',
  '🤤': 'drool yum hungry',
  '🥵': 'hot garmi spicy',
  '🥶': 'cold thand freeze',
  '🤯': 'mind blown shock boom',
  '🤠': 'cowboy yeehaw',
  '🥳': 'party celebrate birthday bday',
  '😎': 'cool sunglasses swag boss',
  '🤓': 'nerd study padhai',
  '🥺': 'please cute sorry puppy eyes',
  '🥹': 'emotional proud happy tears',
  '😢': 'sad cry tear rona dukhi',
  '😭': 'cry sob sad rona bahut',
  '😱': 'shock omg scared darr',
  '😡': 'angry mad rage gussa',
  '😠': 'angry mad gussa',
  '🤬': 'angry curse mad gussa',
  '😈': 'devil evil naughty',
  '💀': 'skull dead rip lol',
  '💩': 'poop funny',
  '🤡': 'clown joker funny',
  '👻': 'ghost boo bhoot',
  '🤖': 'robot ai bot',
  '👋': 'hi hello bye wave namaste',
  '👌': 'ok nice perfect mast badiya',
  '🤌': 'chef kiss perfect superb',
  '✌️': 'peace victory chill',
  '🤞': 'fingers crossed luck hope',
  '🤟': 'love you rock',
  '🤘': 'rock cool swag',
  '🤙': 'call me bro chill',
  '👍': 'thumbs up yes ok good like sahi haan',
  '👎': 'thumbs down no bad nahi',
  '👊': 'punch fist bro',
  '👏': 'clap applause bravo wah taali',
  '🙌': 'hurray celebrate praise wah',
  '🫶': 'heart hands love pyar',
  '🤝': 'handshake deal dosti friend',
  '🙏': 'pray please thanks namaste dhanyawad sorry',
  '💪': 'strong muscle gym power takat',
  '👀': 'eyes look dekh watch',
  '🫂': 'hug gale milna comfort',
  '💃': 'dance party naach',
  '🕺': 'dance party naach',
  '❤️': 'heart love red dil pyar ishq',
  '🧡': 'orange heart love',
  '💛': 'yellow heart friendship dosti',
  '💚': 'green heart love haxchat',
  '💙': 'blue heart trust',
  '💜': 'purple heart love',
  '🖤': 'black heart dark swag',
  '🤍': 'white heart pure peace',
  '🩷': 'pink heart cute love',
  '💔': 'broken heart sad dhoka',
  '❤️‍🔥': 'fire heart passion love',
  '💯': 'hundred 100 perfect sach',
  '🔥': 'fire hot lit aag badiya zabardast',
  '✨': 'sparkle magic shine chamak',
  '🌟': 'star shine super',
  '⭐': 'star favorite',
  '👑': 'crown king queen raja rani boss',
  '💎': 'diamond gem premium',
  '🌹': 'rose flower love gulab',
  '🎉': 'party tada celebrate bday mubarak',
  '🎊': 'confetti celebrate party',
  '🎈': 'balloon birthday party',
  '🎁': 'gift present tohfa',
  '🎂': 'cake birthday bday happy',
  '🪔': 'diya diwali deepawali festival',
  '🏏': 'cricket bat ball india match ipl',
  '⚽': 'football soccer match goal',
  '🏆': 'trophy win champion winner jeet',
  '🥇': 'gold medal winner first',
  '🎮': 'game gaming pubg bgmi ff',
  '🎧': 'headphones music gaana',
  '🎵': 'music song gaana',
  '🎶': 'music song gaana',
  '☕': 'coffee tea chai morning',
  '🍵': 'tea chai green',
  '🍕': 'pizza food khana party',
  '🍔': 'burger food khana',
  '🍟': 'fries snacks',
  '🍛': 'curry rice biryani khana',
  '🍦': 'ice cream dessert',
  '🍫': 'chocolate sweet',
  '🥭': 'mango aam fruit',
  '🍉': 'watermelon tarbooz',
  '🐶': 'dog puppy kutta cute',
  '🐱': 'cat kitty billi cute',
  '🦁': 'lion sher king',
  '🐯': 'tiger bagh',
  '🦚': 'peacock mor india',
  '🦋': 'butterfly titli pretty',
  '🌞': 'sun good morning subah',
  '☀️': 'sun sunny good morning subah',
  '🌙': 'moon night good night chaand raat',
  '🌈': 'rainbow colorful indradhanush',
  '🌧️': 'rain baarish monsoon',
  '⚡': 'lightning fast flash bijli',
  '🚀': 'rocket launch fast speed',
  '✈️': 'plane flight travel yatra',
  '🚗': 'car drive gaadi',
  '🏍️': 'bike ride',
  '🛵': 'scooter scooty',
  '📍': 'location pin map jagah',
  '🏠': 'home ghar house',
  '🕌': 'mosque masjid eid',
  '🛕': 'temple mandir',
  '📱': 'phone mobile call',
  '💻': 'laptop computer work coding',
  '📞': 'call phone baat',
  '🎥': 'video camera call',
  '📷': 'camera photo pic',
  '📸': 'photo selfie click',
  '🔒': 'lock secure privacy safe',
  '💡': 'idea light bulb',
  '💰': 'money paisa cash rich',
  '💸': 'money fly expense paisa',
  '📚': 'books study padhai',
  '⏰': 'alarm time wake up subah',
  '✅': 'check done yes ok sahi',
  '❌': 'no wrong cancel galat',
  '⚠️': 'warning alert dhyan',
  '🔔': 'bell notification alert',
  '🇮🇳': 'india bharat flag tiranga',
  '🇺🇸': 'usa america flag',
  '🇬🇧': 'uk britain flag',
  '🇦🇪': 'uae dubai flag',
  '🇨🇦': 'canada flag',
  '🇦🇺': 'australia flag',
  '🇵🇰': 'pakistan flag',
  '🇧🇩': 'bangladesh flag',
  '🇳🇵': 'nepal flag',
  '🇱🇰': 'sri lanka flag',
};

export type GifCategory =
  | 'All'
  | 'Trending'
  | 'Greetings'
  | 'Laugh'
  | 'Love'
  | 'Celebrate'
  | 'Reactions'
  | 'Desi Vibes'
  | 'Sports'
  | 'Daily Mood';

export const GIF_CATEGORIES: GifCategory[] = [
  'All',
  'Trending',
  'Greetings',
  'Laugh',
  'Love',
  'Celebrate',
  'Reactions',
  'Desi Vibes',
  'Sports',
  'Daily Mood',
];

export type GifAnimation = 'bounce' | 'pulse' | 'wiggle' | 'float' | 'pop' | 'spin-slow';

/** Built-in animated GIF sticker cards users can send instantly — plus custom device .gif uploads */
export interface QuickGifCard {
  id: string;
  label: string;
  emoji: string;
  subEmoji?: string;
  category: Exclude<GifCategory, 'All'>;
  gradient: string;
  animation: GifAnimation;
  caption: string;
  keywords: string;
}

export const QUICK_GIF_CARDS: QuickGifCard[] = [
  // Trending
  { id: 'gif_hi', label: 'HELLO!', emoji: '👋', subEmoji: '✨', category: 'Trending', gradient: 'from-emerald-500 to-cyan-500', animation: 'wiggle', caption: 'Hey there! 👋', keywords: 'hi hello hey wave namaste' },
  { id: 'gif_lol', label: 'HAHA LOL', emoji: '🤣', subEmoji: '😂', category: 'Trending', gradient: 'from-amber-400 to-orange-500', animation: 'bounce', caption: 'That made me laugh! 🤣', keywords: 'lol haha funny rofl hasna' },
  { id: 'gif_love', label: 'LOVE IT', emoji: '❤️', subEmoji: '✨', category: 'Trending', gradient: 'from-rose-500 to-pink-500', animation: 'pop', caption: 'Love this! ❤️', keywords: 'love heart pyar dil' },
  { id: 'gif_fire', label: 'FIRE!', emoji: '🔥', subEmoji: '💯', category: 'Trending', gradient: 'from-orange-500 to-red-600', animation: 'pulse', caption: 'Absolutely fire! 🔥', keywords: 'fire lit hot aag mast' },
  { id: 'gif_ok', label: 'GOT IT!', emoji: '👍', subEmoji: '✅', category: 'Trending', gradient: 'from-green-500 to-emerald-600', animation: 'pop', caption: 'Got it, thanks! 👍', keywords: 'ok yes done thumbs up' },
  { id: 'gif_party', label: 'PARTY TIME', emoji: '🎉', subEmoji: '🪩', category: 'Trending', gradient: 'from-violet-500 to-fuchsia-500', animation: 'wiggle', caption: 'Let’s celebrate! 🎉', keywords: 'party celebrate dance cheers' },
  { id: 'gif_wow', label: 'WHOA!', emoji: '🤩', subEmoji: '🌟', category: 'Trending', gradient: 'from-sky-500 to-indigo-500', animation: 'pop', caption: 'Whoa, amazing! 🤩', keywords: 'wow amazing omg super' },
  { id: 'gif_mindblown', label: 'MIND BLOWN', emoji: '🤯', subEmoji: '💥', category: 'Trending', gradient: 'from-fuchsia-600 to-orange-500', animation: 'pulse', caption: 'No way! Mind blown! 🤯', keywords: 'shock omg crazy mind blown' },

  // Greetings
  { id: 'gif_gm', label: 'GOOD MORNING', emoji: '🌅', subEmoji: '☀️', category: 'Greetings', gradient: 'from-amber-400 via-orange-400 to-rose-400', animation: 'float', caption: 'Good morning! Have a great day! ☀️', keywords: 'good morning gm subah sunrise' },
  { id: 'gif_gn', label: 'GOOD NIGHT', emoji: '🌙', subEmoji: '✨', category: 'Greetings', gradient: 'from-indigo-700 via-blue-800 to-slate-900', animation: 'float', caption: 'Good night, sweet dreams! 🌙', keywords: 'good night gn sleep raat neend' },
  { id: 'gif_bye', label: 'BYE BYE!', emoji: '👋', subEmoji: '💨', category: 'Greetings', gradient: 'from-cyan-500 to-blue-600', animation: 'wiggle', caption: 'See you soon! Bye! 👋', keywords: 'bye goodbye tata see you' },
  { id: 'gif_welcome', label: 'WELCOME!', emoji: '🤗', subEmoji: '🎊', category: 'Greetings', gradient: 'from-teal-500 to-emerald-500', animation: 'pop', caption: 'Welcome! Glad you’re here! 🤗', keywords: 'welcome hug swagat' },
  { id: 'gif_whats_up', label: 'WHAT’S UP?', emoji: '😎', subEmoji: '✌️', category: 'Greetings', gradient: 'from-emerald-500 to-teal-700', animation: 'wiggle', caption: 'What’s up? All good? 😎', keywords: 'wassup whats up bro kya haal' },
  { id: 'gif_miss_you', label: 'MISS YOU', emoji: '🥺', subEmoji: '💭', category: 'Greetings', gradient: 'from-purple-500 to-indigo-600', animation: 'float', caption: 'Missing you! Call soon! 🥺', keywords: 'miss you yaad' },

  // Laugh
  { id: 'gif_dead_laugh', label: 'I’M DEAD', emoji: '💀', subEmoji: '😂', category: 'Laugh', gradient: 'from-slate-600 to-zinc-800', animation: 'wiggle', caption: 'I’m literally laughing too hard! 💀', keywords: 'dead laugh funny lol' },
  { id: 'gif_hehe', label: 'HEHEHE', emoji: '🤭', subEmoji: '😏', category: 'Laugh', gradient: 'from-pink-400 to-orange-400', animation: 'wiggle', caption: 'Hehehe… guilty! 🤭', keywords: 'hehe giggle naughty funny' },
  { id: 'gif_cry_laugh', label: 'ROFL', emoji: '😭', subEmoji: '🤣', category: 'Laugh', gradient: 'from-yellow-500 to-red-500', animation: 'bounce', caption: 'Stop I can’t breathe 😂', keywords: 'rofl cry laugh hasna' },
  { id: 'gif_clown', label: 'JOKER MODE', emoji: '🤡', subEmoji: '🎪', category: 'Laugh', gradient: 'from-red-500 to-purple-600', animation: 'wiggle', caption: 'Peak comedy right there! 🤡', keywords: 'clown joke comedy mazaak' },
  { id: 'gif_meme', label: 'MEME GOLD', emoji: '😆', subEmoji: '🏆', category: 'Laugh', gradient: 'from-amber-500 to-lime-500', animation: 'pop', caption: 'Certified meme gold! 😆', keywords: 'meme funny gold lol' },

  // Love
  { id: 'gif_hug', label: 'BIG HUG', emoji: '🫂', subEmoji: '💛', category: 'Love', gradient: 'from-amber-500 to-pink-500', animation: 'pop', caption: 'Sending you a giant hug! 🫂', keywords: 'hug comfort jhappi love' },
  { id: 'gif_kiss', label: 'MWAH!', emoji: '😘', subEmoji: '💋', category: 'Love', gradient: 'from-pink-500 to-rose-600', animation: 'pop', caption: 'Sending love! 😘', keywords: 'kiss mwah love pyar chumma' },
  { id: 'gif_heart_rain', label: 'ALL MY LOVE', emoji: '💖', subEmoji: '💕', category: 'Love', gradient: 'from-fuchsia-500 to-rose-500', animation: 'float', caption: 'All my love to you! 💖', keywords: 'heart love romance pyar' },
  { id: 'gif_rose', label: 'FOR YOU', emoji: '🌹', subEmoji: '✨', category: 'Love', gradient: 'from-red-600 to-pink-500', animation: 'float', caption: 'A rose for you! 🌹', keywords: 'rose flower gulab love' },
  { id: 'gif_couple', label: 'SO CUTE', emoji: '🥰', subEmoji: '🫶', category: 'Love', gradient: 'from-rose-400 to-orange-400', animation: 'pop', caption: 'Aww, that’s so cute! 🥰', keywords: 'cute aww sweet love' },
  { id: 'gif_broken', label: 'OUCH!', emoji: '💔', subEmoji: '😢', category: 'Love', gradient: 'from-slate-700 to-rose-700', animation: 'pulse', caption: 'Ouch… right in the feels 💔', keywords: 'heartbreak sad ouch dard' },

  // Celebrate
  { id: 'gif_bday', label: 'HAPPY B’DAY', emoji: '🎂', subEmoji: '🎈', category: 'Celebrate', gradient: 'from-pink-500 via-purple-500 to-indigo-500', animation: 'bounce', caption: 'Happy Birthday! Have an amazing year! 🎂', keywords: 'birthday bday cake party janamdin' },
  { id: 'gif_congrats', label: 'CONGRATS!', emoji: '🥳', subEmoji: '🎊', category: 'Celebrate', gradient: 'from-emerald-500 to-lime-500', animation: 'bounce', caption: 'Congratulations! So proud of you! 🥳', keywords: 'congrats badhai celebration win' },
  { id: 'gif_cheers', label: 'CHEERS!', emoji: '🥂', subEmoji: '✨', category: 'Celebrate', gradient: 'from-amber-500 to-yellow-500', animation: 'wiggle', caption: 'Cheers to good times! 🥂', keywords: 'cheers toast celebrate party' },
  { id: 'gif_champ', label: 'CHAMPION', emoji: '🏆', subEmoji: '👑', category: 'Celebrate', gradient: 'from-yellow-500 to-orange-600', animation: 'pop', caption: 'You are a true champion! 🏆', keywords: 'trophy winner champion king' },
  { id: 'gif_fireworks', label: 'BOOM BOOM', emoji: '🎆', subEmoji: '🎇', category: 'Celebrate', gradient: 'from-indigo-600 via-fuchsia-500 to-amber-500', animation: 'pulse', caption: 'Time for fireworks! 🎆', keywords: 'fireworks diwali festival party' },
  { id: 'gif_diwali', label: 'SHUBH DIWALI', emoji: '🪔', subEmoji: '✨', category: 'Celebrate', gradient: 'from-orange-500 via-amber-500 to-yellow-500', animation: 'pulse', caption: 'Happy Diwali! May it shine bright! 🪔', keywords: 'diwali festival diya deepawali' },

  // Reactions
  { id: 'gif_thanks', label: 'THANK YOU', emoji: '🙏', subEmoji: '💚', category: 'Reactions', gradient: 'from-teal-500 to-emerald-500', animation: 'pop', caption: 'Thank you so much! 🙏', keywords: 'thanks thank you dhanyawad shukriya' },
  { id: 'gif_sorry', label: 'SO SORRY', emoji: '🙏', subEmoji: '😔', category: 'Reactions', gradient: 'from-blue-500 to-slate-600', animation: 'float', caption: 'Really sorry about that! 😔', keywords: 'sorry maaf apology' },
  { id: 'gif_clap', label: 'APPLAUSE', emoji: '👏', subEmoji: '🔥', category: 'Reactions', gradient: 'from-emerald-600 to-cyan-600', animation: 'pop', caption: 'Standing ovation! 👏', keywords: 'clap bravo applause wah taali' },
  { id: 'gif_angry', label: 'SO MAD!', emoji: '😡', subEmoji: '💢', category: 'Reactions', gradient: 'from-red-600 to-orange-600', animation: 'wiggle', caption: 'Serious anger mode! 😡', keywords: 'angry mad rage gussa' },
  { id: 'gif_think', label: 'HMMM…', emoji: '🤔', subEmoji: '❓', category: 'Reactions', gradient: 'from-indigo-500 to-cyan-600', animation: 'wiggle', caption: 'Let me think about that… 🤔', keywords: 'think hmm soch wait' },
  { id: 'gif_no', label: 'NO WAY!', emoji: '🙅', subEmoji: '❌', category: 'Reactions', gradient: 'from-rose-600 to-red-700', animation: 'wiggle', caption: 'Nope, not happening! 🙅', keywords: 'no nope nah never nahi' },
  { id: 'gif_yes', label: 'YESSS!!', emoji: '🙌', subEmoji: '⚡', category: 'Reactions', gradient: 'from-green-500 to-teal-500', animation: 'bounce', caption: 'Yesss! Let’s go! 🙌', keywords: 'yes haan lets go awesome' },
  { id: 'gif_shh', label: 'TOP SECRET', emoji: '🤫', subEmoji: '🔒', category: 'Reactions', gradient: 'from-slate-700 to-emerald-800', animation: 'pulse', caption: 'Shh… top secret! 🤫', keywords: 'secret quiet shh chup' },
  { id: 'gif_eyes', label: 'SPILL TEA', emoji: '👀', subEmoji: '🍿', category: 'Reactions', gradient: 'from-amber-500 to-rose-500', animation: 'pop', caption: 'Watching closely… spill the tea! 👀', keywords: 'eyes gossip popcorn tea dekh' },

  // Desi Vibes
  { id: 'gif_namaste', label: 'NAMASTE JI', emoji: '🙏', subEmoji: '🪷', category: 'Desi Vibes', gradient: 'from-orange-500 via-amber-500 to-green-600', animation: 'pop', caption: 'Namaste ji! Kaise ho? 🙏', keywords: 'namaste india desi pranam hello' },
  { id: 'gif_chai', label: 'CHAI TIME', emoji: '☕', subEmoji: '🍪', category: 'Desi Vibes', gradient: 'from-amber-600 to-orange-700', animation: 'float', caption: 'Chai pe milte hain! ☕', keywords: 'chai tea coffee evening shaam' },
  { id: 'gif_swag', label: 'FULL SWAG', emoji: '😎', subEmoji: '👑', category: 'Desi Vibes', gradient: 'from-zinc-800 via-emerald-700 to-cyan-600', animation: 'wiggle', caption: 'Full swag, zero tension! 😎', keywords: 'swag attitude style boss mast' },
  { id: 'gif_jhakaas', label: 'JHAKAAS!', emoji: '👌', subEmoji: '🔥', category: 'Desi Vibes', gradient: 'from-emerald-500 to-yellow-500', animation: 'pop', caption: 'Ek number, jhakaas! 👌', keywords: 'jhakaas mast badiya awesome super' },
  { id: 'gif_paisa', label: 'PAISA HI PAISA', emoji: '💸', subEmoji: '🤑', category: 'Desi Vibes', gradient: 'from-green-600 to-emerald-400', animation: 'bounce', caption: 'Paisa hi paisa hoga! 💸', keywords: 'money paisa rich salary party' },
  { id: 'gif_balle', label: 'BALLE BALLE', emoji: '💃', subEmoji: '🕺', category: 'Desi Vibes', gradient: 'from-pink-600 to-orange-500', animation: 'bounce', caption: 'Balle balle! Full celebration! 💃', keywords: 'dance bhangra party shaadi' },

  // Sports
  { id: 'gif_six', label: 'MASSIVE SIX!', emoji: '🏏', subEmoji: '💥', category: 'Sports', gradient: 'from-blue-600 to-cyan-500', animation: 'pop', caption: 'What a shot! Out of the park! 🏏', keywords: 'cricket six india ipl match' },
  { id: 'gif_goal', label: 'GOOOAL!', emoji: '⚽', subEmoji: '🥅', category: 'Sports', gradient: 'from-emerald-600 to-green-400', animation: 'bounce', caption: 'GOOOAL! What a strike! ⚽', keywords: 'goal football soccer match' },
  { id: 'gif_india', label: 'TEAM INDIA', emoji: '🇮🇳', subEmoji: '🏆', category: 'Sports', gradient: 'from-orange-500 via-sky-500 to-green-600', animation: 'pulse', caption: 'Go India! Jeetega India! 🇮🇳', keywords: 'india bharat cricket win flag' },
  { id: 'gif_gaming', label: 'GG EZ!', emoji: '🎮', subEmoji: '🔥', category: 'Sports', gradient: 'from-violet-600 to-indigo-600', animation: 'wiggle', caption: 'Good game! Let’s play another! 🎮', keywords: 'game gaming gg pubg bgmi' },

  // Daily Mood
  { id: 'gif_busy', label: 'WORKING HARD', emoji: '💻', subEmoji: '⚡', category: 'Daily Mood', gradient: 'from-slate-700 to-cyan-700', animation: 'pulse', caption: 'Heads down working right now 💻', keywords: 'work coding busy office laptop' },
  { id: 'gif_sleepy', label: 'SO SLEEPY', emoji: '😴', subEmoji: '💤', category: 'Daily Mood', gradient: 'from-indigo-600 to-purple-800', animation: 'float', caption: 'My eyes are closing… 😴', keywords: 'sleep tired neend rest' },
  { id: 'gif_hungry', label: 'FEED ME!', emoji: '🍕', subEmoji: '🍔', category: 'Daily Mood', gradient: 'from-orange-500 to-amber-500', animation: 'bounce', caption: 'Super hungry right now! 🍕', keywords: 'food hungry pizza burger khana bhook' },
  { id: 'gif_music', label: 'VIBING', emoji: '🎧', subEmoji: '🎶', category: 'Daily Mood', gradient: 'from-fuchsia-600 to-cyan-500', animation: 'float', caption: 'Just vibing to good music 🎧', keywords: 'music vibe song gaana chill' },
  { id: 'gif_onmyway', label: 'ON MY WAY', emoji: '🚀', subEmoji: '💨', category: 'Daily Mood', gradient: 'from-cyan-500 to-emerald-500', animation: 'pop', caption: 'On my way! Almost there! 🚀', keywords: 'omw coming fast rocket pahunch' },
  { id: 'gif_star', label: 'SHINING', emoji: '🌟', subEmoji: '✨', category: 'Daily Mood', gradient: 'from-yellow-400 to-amber-600', animation: 'spin-slow', caption: 'Keep shining bright! 🌟', keywords: 'star shine sparkle motivate' },
];

export const QUICK_GIF_MAP: Record<string, QuickGifCard> = Object.fromEntries(
  QUICK_GIF_CARDS.map((card) => [card.id, card]),
);

const QUICK_GIF_PREFIX = '[HAXGIF:';

/** Encodes a Quick GIF card into a compact marker text string (no Firestore schema change needed). */
export function buildQuickGifText(card: QuickGifCard): string {
  return `${QUICK_GIF_PREFIX}${card.id}] ${card.emoji} ${card.caption}`;
}

/** Parses a message text string back into a QuickGifCard if it was sent as one. */
export function parseQuickGifText(text: string): QuickGifCard | null {
  if (!text || !text.startsWith(QUICK_GIF_PREFIX)) return null;
  const endIdx = text.indexOf(']');
  if (endIdx <= QUICK_GIF_PREFIX.length) return null;
  const id = text.slice(QUICK_GIF_PREFIX.length, endIdx).trim();
  return QUICK_GIF_MAP[id] || null;
}

export function getGifAnimationClass(animation: GifAnimation): string {
  switch (animation) {
    case 'bounce': return 'animate-bounce';
    case 'pulse': return 'animate-pulse';
    case 'wiggle': return 'hax-anim-wiggle';
    case 'float': return 'hax-anim-float';
    case 'pop': return 'hax-anim-pop';
    case 'spin-slow': return 'hax-anim-spin-slow';
    default: return 'hax-anim-float';
  }
}
