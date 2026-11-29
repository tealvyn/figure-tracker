const assetRoot = new URL('../assets/events/', import.meta.url);

const piece = (asset, anchor, width, options = {}) => ({ asset, anchor, width, ...options });

export const EVENT_DECORATION_LAYOUTS = {
  halloween: {
    banner: 'repeat',
    desktop: [
      piece('web', 'north-west', 125),
      piece('north', 'north-east', 252),
      piece('motion', 'hanging-east', 69, { motion: 'sway' }),
      piece('corner', 'south-west', 174),
      piece('corner', 'south-east', 211, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east', 139),
      piece('motion', 'hanging-east', 44, { motion: 'sway' }),
      piece('corner', 'south-west', 106),
      piece('corner', 'south-east', 103, { mirror: true })
    ]
  },
  christmas: {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-east', 252),
      piece('crest', 'north-west', 121),
      piece('motion', 'high-east', 87, { motion: 'glint' }),
      piece('corner', 'south-east', 242),
      piece('corner', 'south-west', 154, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east-below', 123),
      piece('motion', 'east', 64, { motion: 'glint' }),
      piece('corner', 'south-east', 123)
    ]
  },
  'new-year': {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-east', 274),
      piece('corner', 'south-west', 212),
      piece('north', 'south-east', 159, { mirror: true }),
      piece('motion', 'west', 97, { motion: 'ribbon' })
    ],
    mobile: [
      piece('north', 'north-east-below', 140),
      piece('corner', 'south-east', 124),
      piece('motion', 'low-west', 63, { motion: 'ribbon' })
    ]
  },
  winter: {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-west', 229, { mirror: true }),
      piece('north', 'north-east', 257),
      piece('corner', 'south-west', 184),
      piece('corner', 'south-east', 213, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east-below', 138),
      piece('corner', 'south-east', 119),
      piece('badge', 'low-west', 55)
    ]
  },
  valentine: {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-east', 265),
      piece('badge', 'west', 65),
      piece('corner', 'south-west', 215),
      piece('north', 'south-east', 175, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east-below', 147),
      piece('corner', 'south-east', 126),
      piece('badge', 'low-west', 46)
    ]
  },
  sakura: {
    banner: 'center',
    desktop: [
      piece('north', 'north-west', 214, { mirror: true }),
      piece('north', 'north-east', 286),
      piece('motion', 'high-east', 90, { motion: 'sway' }),
      piece('corner', 'south-west', 218),
      piece('petal', 'petal-left', 18, { motion: 'petal', delay: '-6s' }),
      piece('petal', 'petal-right', 15, { motion: 'petal', delay: '-2s' }),
      piece('petal', 'petal-far', 14, { motion: 'petal', delay: '-10s' })
    ],
    mobile: [
      piece('north', 'north-east-below', 145),
      piece('motion', 'east', 66, { motion: 'sway' }),
      piece('corner', 'south-east', 124),
      piece('petal', 'petal-left', 15, { motion: 'petal', delay: '-6s' }),
      piece('petal', 'petal-far', 12, { motion: 'petal', delay: '-10s' })
    ]
  },
  summer: {
    banner: 'center',
    desktop: [
      piece('north', 'north-west', 235, { mirror: true }),
      piece('north', 'north-east', 270),
      piece('corner', 'south-east', 244),
      piece('badge', 'south-west', 100)
    ],
    mobile: [
      piece('north', 'north-east-below', 149),
      piece('corner', 'south-east', 118),
      piece('badge', 'south-west', 63)
    ]
  },
  autumn: {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-east', 270),
      piece('badge', 'west', 100),
      piece('corner', 'south-west', 227),
      piece('corner', 'south-east', 197, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east-below', 145),
      piece('corner', 'south-east', 134),
      piece('badge', 'low-west', 54)
    ]
  },
  'miku-day': {
    banner: 'repeat',
    desktop: [
      piece('north', 'north-east', 269),
      piece('crest', 'north-west', 113),
      piece('corner', 'south-west', 212),
      piece('motion', 'east', 121, { motion: 'ribbon' })
    ],
    mobile: [
      piece('north', 'north-east-below', 133),
      piece('corner', 'south-east', 134),
      piece('motion', 'south-west', 77, { motion: 'ribbon' })
    ]
  },
  'miku-birthday': {
    banner: 'caption',
    desktop: [
      piece('north', 'north-east', 264),
      piece('north', 'north-west', 137, { mirror: true }),
      piece('corner', 'south-east', 237),
      piece('corner', 'south-west', 138, { mirror: true })
    ],
    mobile: [
      piece('north', 'north-east-below', 135),
      piece('corner', 'south-east', 130)
    ]
  },
  custom: {
    banner: 'repeat',
    desktop: [piece('corner', 'south-east', 188), piece('badge', 'north-east', 115)],
    mobile: [piece('corner', 'south-east', 113)]
  }
};

function assetUrl(folder, name) {
  return new URL(`${folder}/${name}.svg`, assetRoot).href;
}

function decorativeLayer(tag, className) {
  const el = document.createElement(tag);
  el.className = className;
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function initEventDecorations() {
  const body = document.body;
  const scene = decorativeLayer('div', 'event-scene');
  const banner = decorativeLayer('div', 'event-banner');
  const dock = decorativeLayer('span', 'event-dock-trim');
  const mobile = window.matchMedia('(max-width: 1024px)');
  document.querySelector('.app-background').append(scene);
  document.querySelector('.workspace-header').after(banner);
  document.getElementById('appSidebar').append(dock);
  banner.hidden = dock.hidden = true;

  let appearanceKey;
  let selection;

  function clear() {
    scene.replaceChildren();
    banner.hidden = dock.hidden = true;
    banner.removeAttribute('style');
    dock.removeAttribute('style');
    body.style.removeProperty('--event-heading-art');
    body.style.removeProperty('--event-panel-art');
    body.removeAttribute('data-event-art');
    body.removeAttribute('data-event-decor');
  }

  function mount(event, level) {
    const folder = event?.custom ? 'custom' : event?.id;
    const theme = level !== 'off' && EVENT_DECORATION_LAYOUTS[folder];
    const viewport = mobile.matches ? 'mobile' : 'desktop';
    const key = theme ? `${folder}:${level}:${viewport}` : '';
    if (appearanceKey === key) return;
    appearanceKey = key;
    clear();
    if (!theme) return;

    const url = name => `url("${assetUrl(folder, name)}")`;
    body.dataset.eventArt = folder;
    body.dataset.eventDecor = level;
    body.style.setProperty('--event-heading-art', url('badge'));
    dock.style.backgroundImage = url('crest');
    dock.hidden = false;
    if (level === 'full') {
      body.style.setProperty('--event-panel-art', url('crest'));
      banner.style.backgroundImage = url('banner');
      banner.dataset.arrangement = theme.banner;
      banner.hidden = false;
    }
    const placements = level === 'full'
      ? theme[viewport]
      : [piece('badge', viewport === 'mobile' ? 'east' : 'south-west', viewport === 'mobile' ? 44 : 61)];
    scene.replaceChildren(...placements.map(art => {
      const image = decorativeLayer('img', 'event-scene-art');
      image.alt = '';
      image.draggable = false;
      image.decoding = 'async';
      image.dataset.anchor = art.anchor;
      image.style.setProperty('--art-width', `${art.width}px`);
      if (art.mirror) image.dataset.mirror = '';
      if (art.motion) image.dataset.motionArt = art.motion;
      if (art.delay) image.style.setProperty('--art-delay', art.delay);
      image.src = assetUrl(folder, art.asset);
      return image;
    }));
  }

  function sync(event, level, movement, quality) {
    selection = [event, level, movement, quality];
    mount(event, level);
    const hasMotion = event && appearanceKey && movement && quality !== 'off';
    if (hasMotion) {
      if (body.dataset.eventMotion !== quality) body.dataset.eventMotion = quality;
    } else if (body.hasAttribute('data-event-motion')) {
      body.removeAttribute('data-event-motion');
    }
    body.toggleAttribute('data-event-paused', Boolean(hasMotion && document.hidden));
  }

  const changeViewport = () => { if (selection) sync(...selection); };
  if (mobile.addEventListener) mobile.addEventListener('change', changeViewport);
  else mobile.addListener(changeViewport);
  return sync;
}
