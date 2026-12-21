import { button, el } from './widgets.js';

export function createRoomPanel({ create, join, leave }) {
  const input = el('input', {
    class: 'ui-text',
    type: 'text',
    maxlength: 10,
    autocomplete: 'off',
    placeholder: 'Room code',
    'aria-label': 'Room code',
  });
  input.value = new URLSearchParams(location.search).get('room') || '';
  const status = el('p', { role: 'status', text: 'Create a room or enter an invite code.' });
  const invite = el('input', { class: 'ui-text', readonly: '', 'aria-label': 'Room invite link' });
  const count = el('p');
  const hostButton = button('Create room', create, { variant: 'is-primary' });
  const joinButton = button('Join room', () => join(input.value));
  const copy = button('Copy invite', async () => {
    try {
      await navigator.clipboard.writeText(invite.value);
      status.textContent = 'Invite copied.';
    } catch {
      invite.select();
    }
  });
  const share = el('div', { class: 'ui-room-controls' }, count, invite, copy, button('Leave room', leave));
  const form = el('div', { class: 'ui-room-controls' }, hostButton, input, joinButton);
  share.hidden = true;
  return {
    element: el('div', { class: 'ui-room-controls' }, form, share, status),
    render(state) {
      form.hidden = state.active;
      share.hidden = !state.active;
      input.disabled = joinButton.disabled = hostButton.disabled = state.pending;
      if (status.dataset.last !== state.status) status.textContent = state.status;
      status.dataset.last = state.status;
      count.textContent = state.active ? `${state.drivers} / 6 drivers  ·  ${state.code}` : '';
      if (!state.active) return;
      const url = new URL(location.href);
      url.searchParams.set('mode', 'houston');
      url.searchParams.set('room', state.code);
      url.searchParams.delete('debug');
      invite.value = url.href;
    },
  };
}
