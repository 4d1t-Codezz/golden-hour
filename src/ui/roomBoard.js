import { el } from './widgets.js';

const REFRESH_MS = 200;

/** Best score first; drivers who are level keep the order in which they joined. */
export const rankDrivers = (drivers) => [...drivers].sort((a, b) => b.points - a.points || a.id - b.id);

/** The running scores of everyone in the room, while driving. */
export function createRoomBoard(container, glass) {
  const list = el('ol');
  const board = el('div', { class: 'ui-board', 'aria-hidden': 'true' }, list);
  container.append(board);
  glass.add(board, { density: 0.35, from: [-30, 0], flows: true });
  let refreshed = -Infinity;
  let last = '';
  return {
    /** drivers: [{ id, name, points, chain, isYou, away }], or null outside a room. */
    update(drivers, now = performance.now()) {
      const isShown = Boolean(drivers && drivers.length > 1);
      glass.show(board, isShown);
      if (!isShown || now - refreshed < REFRESH_MS) return;
      refreshed = now;
      const rows = rankDrivers(drivers).map(({ name, points, chain, isYou, away }) => [name, away ? 'Paused' : points.toLocaleString(), chain && !away ? `×${chain}` : '', isYou]);
      const text = JSON.stringify(rows);
      if (text === last) return;
      last = text;
      list.replaceChildren(
        ...rows.map(([name, points, chain, isYou]) =>
          el('li', { class: isYou ? 'is-you' : '' }, el('span', { class: 'ui-board-name', text: name }), el('span', { class: 'ui-board-chain', text: chain }), el('span', { class: 'ui-board-points', text: points })),
        ),
      );
    },
  };
}
