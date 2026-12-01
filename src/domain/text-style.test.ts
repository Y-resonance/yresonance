import { describe, expect, it } from 'vitest';
import { textBoxClasses, textStyleClasses, valueStyleClasses } from './text-style';

describe('text style classes', () => {
  it('produces nothing when no style is stored so elements keep their own defaults', () => {
    expect(textStyleClasses(undefined)).toBeUndefined();
    expect(textStyleClasses({})).toBeUndefined();
  });

  it('only emits classes for the properties that were set', () => {
    expect(textStyleClasses({ size: 'lg' })).toBe('text-lg');
    expect(textStyleClasses({ weight: 'semibold', tone: 'muted' })).toBe(
      'font-semibold text-muted-foreground',
    );
  });

  it('widens tracking with uppercase so the label does not read as a cramped block', () => {
    expect(textStyleClasses({ transform: 'uppercase' })).toBe('uppercase tracking-wide');
    expect(textStyleClasses({ transform: 'none' })).toBe('normal-case');
  });

  it('keeps vertical alignment out of the text classes so it can style the box instead', () => {
    expect(textStyleClasses({ verticalAlign: 'center' })).toBeUndefined();
    expect(textBoxClasses({ verticalAlign: 'center' })).toBe('justify-center');
    expect(textBoxClasses({ verticalAlign: 'bottom' })).toBe('justify-end');
    expect(textBoxClasses({ size: 'lg' })).toBeUndefined();
  });

  it('keeps a value fluid at every size and aligns its box so the comparison line follows', () => {
    expect(valueStyleClasses(undefined)).toEqual({
      box: undefined,
      value: 'text-[clamp(1.25rem,13cqi,2.25rem)]',
    });
    expect(valueStyleClasses({ size: 'lg', align: 'center', weight: 'bold' })).toEqual({
      box: 'text-center',
      value: 'text-[clamp(1.5rem,18cqi,3rem)] font-bold [&_:is(h1,h2,h3,h4,h5,h6)]:font-bold!',
    });
  });
});
