import * as THREE from 'three';
import { el } from './widgets.js';

const VISIBLE_WITHIN = 400;
const FAINT_BEYOND = 120;
const ABOVE_ROOF = 1.75;

/** Names over the cars of friends. They are page text, so they stay sharp at speed and show through traffic. */
export function createFriendTags(container) {
  const layer = el('div', { class: 'ui-tags', 'aria-hidden': 'true' });
  container.append(layer);
  const tags = new Map();
  const point = new THREE.Vector3();

  function tagOf(id) {
    if (!tags.has(id)) {
      const name = el('strong');
      const away = el('span');
      const tag = el('div', { class: 'ui-tag' }, name, away);
      layer.append(tag);
      tags.set(id, { tag, name, away });
    }
    return tags.get(id);
  }

  return {
    update(friends, camera, isShown) {
      layer.hidden = !isShown || !friends.length;
      if (layer.hidden) return;
      for (const [id, { tag }] of tags) {
        if (friends.some((friend) => friend.id === id)) continue;
        tag.remove();
        tags.delete(id);
      }
      for (const friend of friends) {
        const { tag, name, away } = tagOf(friend.id);
        point.set(friend.x, friend.y + ABOVE_ROOF, friend.z).project(camera);
        tag.hidden = friend.distance > VISIBLE_WITHIN || Math.abs(point.z) > 1;
        if (tag.hidden) continue;
        if (name.textContent !== friend.name) name.textContent = friend.name;
        const metres = friend.distance > FAINT_BEYOND ? `${Math.round(friend.distance / 10) * 10} m` : '';
        if (away.textContent !== metres) away.textContent = metres;
        tag.style.opacity = friend.distance > FAINT_BEYOND ? 0.6 : 1;
        tag.style.transform = `translate(${((point.x + 1) / 2) * innerWidth}px, ${((1 - point.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
      }
    },
  };
}
