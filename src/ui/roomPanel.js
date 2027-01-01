import { CAR_MODELS } from '../world/carModels.js';
import { MAX_NAME_LENGTH, DEFAULT_NAME, cleanName } from '../game/roomProtocol.js';
import { MAX_DRIVERS } from '../game/rooms.js';
import { inviteUrl } from './invite.js';
import { button, el } from './widgets.js';

const NAME_KEY = 'drive.name';

/** The name friends see; empty until one was chosen. */
export function loadName(storage) {
  try {
    const name = cleanName(storage?.getItem(NAME_KEY));
    return name === DEFAULT_NAME ? '' : name;
  } catch {
    return '';
  }
}

export function createRoomPanel({ storage, create, join, leave, rename, catchUp }) {
  const name = el('input', { class: 'ui-text is-name', type: 'text', maxlength: MAX_NAME_LENGTH, autocomplete: 'off', placeholder: 'Your name', 'aria-label': 'Your name' });
  name.value = loadName(storage);
  name.addEventListener('change', () => {
    name.value = name.value.trim() ? cleanName(name.value) : '';
    try {
      storage?.setItem(NAME_KEY, name.value);
    } catch {
      // The name then lasts until the page closes.
    }
    rename(name.value);
  });
  const input = el('input', { class: 'ui-text', type: 'text', maxlength: 10, autocomplete: 'off', placeholder: 'Room code', 'aria-label': 'Room code' });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') joinButton.click();
  });
  input.value = new URLSearchParams(location.search).get('room') || '';
  const status = el('p', { role: 'status', text: 'Create a room or enter a code.' });
  const hostButton = button('Create room', create, { variant: 'is-primary' });
  const joinButton = button('Join', () => join(input.value));
  const code = el('output', { class: 'ui-room-code', 'aria-label': 'Room code' });
  const people = el('ul', { class: 'ui-tray ui-room-people' });
  const invite = el('input', { class: 'ui-text is-link', readonly: '', 'aria-label': 'Room invite link' });
  const copy = button('Copy invite link', async () => {
    try {
      await navigator.clipboard.writeText(invite.value);
      status.textContent = 'Link copied. Send it to your friends.';
    } catch {
      invite.hidden = false;
      invite.select();
      status.textContent = 'Copy the link above.';
    }
  }, { variant: 'is-primary' });
  const catchUpButton = button('Catch up with friends', catchUp, { hint: 'T', sound: 'drive' });
  invite.hidden = true;
  const share = el('div', { class: 'ui-room-controls' }, code, invite, copy, people, catchUpButton, button('Leave room', leave, { sound: 'back' }));
  const form = el('div', { class: 'ui-room-controls' }, hostButton, el('p', { text: 'or join a friend' }), el('div', { class: 'ui-room-join' }, input, joinButton));
  share.hidden = true;

  const person = ({ name: who, car, isYou, isHost }) =>
    el('li', {}, el('strong', { text: who }), el('span', { text: [CAR_MODELS[car].label, isYou && 'you', isHost && 'host'].filter(Boolean).join(' · ') }));

  return {
    element: el('div', { class: 'ui-room-controls' }, name, form, share, status),
    get name() {
      return name.value.trim() ? cleanName(name.value) : '';
    },
    render(state) {
      form.hidden = state.active;
      share.hidden = !state.active;
      input.disabled = joinButton.disabled = hostButton.disabled = state.pending;
      if (status.dataset.last !== state.status) status.textContent = state.status;
      status.dataset.last = state.status;
      if (!state.active) return;
      code.textContent = state.code;
      invite.value = inviteUrl(location.href, state.code);
      people.replaceChildren(...state.people.map(person));
      const free = MAX_DRIVERS - state.people.length;
      if (free) people.append(el('li', { class: 'is-free' }, el('span', { text: free === 1 ? 'Room for 1 more' : `Room for ${free} more` })));
      catchUpButton.disabled = state.people.length < 2;
    },
  };
}
