/**
 * Clean-room MIT TextSplitter (SplitText parity, @caowlsourced/core).
 *
 * Implements:
 *  - Grapheme-safe character splitting via `Intl.Segmenter`
 *  - Nested inline tag preservation (`<a>`, `<span>`, `<em>`, `<strong>`)
 *  - Rendered visual line clustering (`getBoundingClientRect().top` grouping)
 *  - Optional `mask: 'lines' | 'words' | 'chars'` overflow-hidden wrappers
 *  - `ResizeObserver` `autoSplit` re-splitting
 *  - Accessible `aria-label` preservation and exact DOM `revert()`
 */
import { getActiveContext } from '../engine.js';
import { toArray } from '../utils.js';

export interface TextSplitterVars {
  type?: string; // e.g. 'chars,words,lines'
  linesClass?: string;
  wordsClass?: string;
  charsClass?: string;
  mask?: 'lines' | 'words' | 'chars';
  tag?: string;
  autoSplit?: boolean;
  aria?: 'auto' | 'none' | 'hidden';
  onSplit?: (self: TextSplitterInstance) => unknown;
}

function segmentGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new (Intl as unknown as { Segmenter: new (l?: string, o?: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(seg.segment(text), (x) => x.segment);
  }
  return Array.from(text);
}

export class TextSplitterInstance {
  public readonly elements: HTMLElement[];
  public chars: HTMLElement[] = [];
  public words: HTMLElement[] = [];
  public lines: HTMLElement[] = [];
  public masks: HTMLElement[] = [];

  private readonly vars: TextSplitterVars;
  private originals = new Map<HTMLElement, { html: string; ariaLabel: string | null }>();
  private ro: ResizeObserver | null = null;
  private lastWidths = new Map<HTMLElement, number>();
  private reverted = false;

  constructor(target: string | Element | Element[], vars: TextSplitterVars = {}) {
    this.vars = vars;
    this.elements = toArray<HTMLElement>(target, getActiveContext()?.scope ?? undefined);
    for (const el of this.elements) {
      this.originals.set(el, {
        html: el.innerHTML,
        ariaLabel: el.getAttribute('aria-label'),
      });
      this.lastWidths.set(el, el.getBoundingClientRect().width);
    }

    this.split();

    if (vars.autoSplit && typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver((entries) => {
        if (this.reverted) return;
        let changed = false;
        for (const e of entries) {
          const el = e.target as HTMLElement;
          const prev = this.lastWidths.get(el) ?? 0;
          const cur = e.contentRect.width;
          if (Math.abs(cur - prev) > 2) {
            this.lastWidths.set(el, cur);
            changed = true;
          }
        }
        if (changed) {
          this.restoreDom();
          this.split();
          this.vars.onSplit?.(this);
        }
      });
      for (const el of this.elements) this.ro.observe(el);
    }

    this.vars.onSplit?.(this);
    getActiveContext()?.trackCleanup(() => this.revert());
  }

  private split(): void {
    this.chars = [];
    this.words = [];
    this.lines = [];
    this.masks = [];

    const types = new Set((this.vars.type ?? 'chars,words,lines').split(',').map((s) => s.trim().toLowerCase()));
    const wantChars = types.has('chars');
    const wantWords = types.has('words') || wantChars;
    const wantLines = types.has('lines');
    const needTempWords = wantLines && !wantWords;
    const tag = this.vars.tag ?? 'div';

    for (const el of this.elements) {
      const text = el.textContent ?? '';
      if (this.vars.aria !== 'none' && !el.getAttribute('aria-label')) {
        el.setAttribute('aria-label', text.trim());
      }

      // Walk DOM nodes recursively preserving nested inline elements (<a>, <em>, <strong>, <span>)
      const builtWords: HTMLElement[] = [];
      const builtChars: HTMLElement[] = [];

      const wrapText = (node: Text, parent: Node) => {
        const frag = document.createDocumentFragment();
        const parts = node.nodeValue?.split(/(\s+)/) ?? [];
        for (const part of parts) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            frag.appendChild(document.createTextNode(part));
            continue;
          }
          if (wantWords || needTempWords) {
            const wEl = document.createElement(tag);
            wEl.style.display = 'inline-block';
            wEl.style.position = 'relative';
            if (wantWords && this.vars.wordsClass) {
              wEl.className = this.vars.wordsClass.replace('++', String(builtWords.length + 1));
            }
            if (this.vars.aria !== 'none') wEl.setAttribute('aria-hidden', 'true');
            if (wantChars) {
              for (const ch of segmentGraphemes(part)) {
                const cEl = document.createElement(tag);
                cEl.style.display = 'inline-block';
                cEl.style.position = 'relative';
                cEl.textContent = ch;
                if (this.vars.charsClass) cEl.className = this.vars.charsClass.replace('++', String(builtChars.length + 1));
                wEl.appendChild(cEl);
                builtChars.push(cEl);
              }
            } else {
              wEl.textContent = part;
            }
            if (wantWords && this.vars.mask === 'words') {
              const mask = document.createElement(tag);
              mask.style.display = 'inline-block';
              mask.style.overflow = 'clip';
              mask.appendChild(wEl);
              frag.appendChild(mask);
              this.masks.push(mask);
            } else {
              frag.appendChild(wEl);
            }
            builtWords.push(wEl);
          } else {
            frag.appendChild(document.createTextNode(part));
          }
        }
        parent.replaceChild(frag, node);
      };

      const walk = (container: Node) => {
        for (const child of Array.from(container.childNodes)) {
          if (child.nodeType === Node.TEXT_NODE) {
            if ((child.nodeValue ?? '').trim().length > 0) wrapText(child as Text, container);
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            walk(child);
          }
        }
      };

      walk(el);
      if (wantWords) this.words.push(...builtWords);
      this.chars.push(...builtChars);

      // Group words into visual lines using rendered boundingClientRect().top
      if (wantLines && builtWords.length > 0) {
        const lineGroups: HTMLElement[][] = [];
        let curTop: number | null = null;
        let curGroup: HTMLElement[] = [];
        for (const w of builtWords) {
          const top = Math.round(w.getBoundingClientRect().top);
          if (curTop === null || Math.abs(top - curTop) <= 4) {
            curGroup.push(w);
            curTop = curTop === null ? top : curTop;
          } else {
            lineGroups.push(curGroup);
            curGroup = [w];
            curTop = top;
          }
        }
        if (curGroup.length > 0) lineGroups.push(curGroup);

        const frag = document.createDocumentFragment();
        for (let li = 0; li < lineGroups.length; li++) {
          const grp = lineGroups[li]!;
          const lineEl = document.createElement(tag);
          lineEl.style.display = 'block';
          lineEl.style.position = 'relative';
          if (this.vars.linesClass) lineEl.className = this.vars.linesClass.replace('++', String(li + 1));
          if (needTempWords) {
            lineEl.textContent = grp.map((w) => w.textContent ?? '').join(' ');
          } else {
            for (let wi = 0; wi < grp.length; wi++) {
              lineEl.appendChild(grp[wi]!);
              if (wi < grp.length - 1) lineEl.appendChild(document.createTextNode(' '));
            }
          }
          if (this.vars.mask === 'lines') {
            const mask = document.createElement(tag);
            mask.style.display = 'block';
            mask.style.overflow = 'clip';
            mask.appendChild(lineEl);
            frag.appendChild(mask);
            this.masks.push(mask);
          } else {
            frag.appendChild(lineEl);
          }
          this.lines.push(lineEl);
        }
        el.innerHTML = '';
        el.appendChild(frag);
      }
    }
  }

  private restoreDom(): void {
    for (const [el, orig] of this.originals.entries()) {
      el.innerHTML = orig.html;
      if (orig.ariaLabel === null) el.removeAttribute('aria-label');
      else el.setAttribute('aria-label', orig.ariaLabel);
    }
  }

  public revert(): void {
    if (this.reverted) return;
    this.reverted = true;
    this.ro?.disconnect();
    this.ro = null;
    this.restoreDom();
  }

  public static create(target: string | Element | Element[], vars?: TextSplitterVars): TextSplitterInstance {
    return new TextSplitterInstance(target, vars);
  }
}

export const TextSplitter = Object.assign(TextSplitterInstance, {
  pluginName: 'TextSplitter',
});
