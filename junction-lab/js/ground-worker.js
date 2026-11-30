// Web Worker: renders a junction's scenery off the main thread. An interchange gets
// two images: a coarse one of the whole area and a sharper one of the middle (and a bridge deck).
import { buildNetwork } from "./network.js?v=7c4";
import { renderGround, renderDeck, deckPx } from "./ground.js?v=7c4";
import { defaultLooks } from "./paint.js?v=7c4";

const looks = defaultLooks();
const nCars = looks.filter((l) => l.kind === 0).length;

self.onmessage = (e) => {
  const { key, type, ringRadius, specs } = e.data;
  const net = buildNetwork(type, { ringRadius });
  for (const sp of specs) {   // one message per image (the page sends the sharpest first)
    const rgba = sp.deck ? renderDeck(net, sp.k) : renderGround(net, sp.k, sp.W, looks, nCars, sp.lhalf);
    const W = sp.deck ? deckPx(net, sp.k) : sp.W;
    self.postMessage({ key, W, half: W / (2 * sp.k), idx: sp.idx, deck: !!sp.deck, n: sp.n || specs.length, rgba }, [rgba.buffer]);
  }
};
