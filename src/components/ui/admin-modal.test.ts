// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminModal } from './admin-modal';
afterEach(cleanup);
describe('administrative modal keyboard access', () => {
  it('contains keyboard focus and restores it on close', () => {
    const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus();
    const view = render(createElement(AdminModal, { labelledBy: 'title', busy: false, onClose: vi.fn() }, createElement('h2', { id: 'title' }, 'Confirmar'), createElement('button', {}, 'Voltar'), createElement('button', {}, 'Confirmar')));
    const panel = view.getByRole('dialog');
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(panel, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Confirmar' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Voltar' }));
    view.unmount(); expect(document.activeElement).toBe(trigger); trigger.remove();
  });
  it('closes on Escape only while no mutation is running', () => {
    const close = vi.fn();
    const props = { labelledBy: 'title', busy: false, onClose: close };
    const content = createElement('h2', { id: 'title' }, 'Confirmar');
    const view = render(createElement(AdminModal, props, content));
    fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' }); expect(close).toHaveBeenCalledOnce();
    view.rerender(createElement(AdminModal, { ...props, busy: true }, content));
    fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' }); expect(close).toHaveBeenCalledOnce();
  });
});
