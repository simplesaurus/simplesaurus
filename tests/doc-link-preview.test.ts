// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { excerptFor, hoverDocLinks } from "../src/doc-link-preview";
import { isDocHref } from "../src/doc-links";
const md = '# Pilot\n\nIntro\n\n## Saturday rota\n\n| Name | Time |\n| --- | --- |\n| Mina | 9 |\n\n## Decisions\n\nUse paper tickets. ^tickets\n';
it('previews the requested section or block, not neighbouring text', () => {
  expect(excerptFor('pilot.md', md, 'saturday-rota').excerpt).toBe('| Name | Time |\n| --- | --- |\n| Mina | 9 |');
  expect(excerptFor('pilot.md', md, '^tickets').excerpt).toBe('Use paper tickets.');
  expect(excerptFor('pilot.md', md, '^missing').excerpt).toBe('Block not found.');
});
it('waits for a local link, displays inert text and dismisses the card when the pointer leaves', async () => {
  vi.useFakeTimers();
  const root = document.body.appendChild(document.createElement('div'));
  const lookup = vi.fn().mockResolvedValue({title:'Pilot', excerpt:'<img> is text'});
  const destroy = hoverDocLinks(root, lookup, isDocHref);
  try {
    const a = root.appendChild(document.createElement('a'));
    a.href='https://example.org/file.md'; a.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
    await vi.advanceTimersByTimeAsync(500); expect(lookup).not.toHaveBeenCalled();
    a.setAttribute('href','../pilot.md'); a.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
    await vi.advanceTimersByTimeAsync(500); expect(lookup).toHaveBeenCalledWith('../pilot.md',false);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('<img>');
    expect(document.querySelector('[role="tooltip"] img')).toBeNull();
    a.dispatchEvent(new MouseEvent('mouseout',{bubbles:true})); expect(document.querySelector('[role="tooltip"]')).toBeNull();
  } finally { destroy(); root.remove(); vi.useRealTimers(); }
});
