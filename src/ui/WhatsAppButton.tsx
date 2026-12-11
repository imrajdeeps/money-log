import { whatsappLink } from '../core/share.ts';
import * as ui from './styles.ts';
import { tr } from '../core/i18n.ts';

// on an Udhaar entry: 40 tall, outlined, as the entry's other buttons
const ENTRY = 'relative min-h-10 px-3 rounded-[10px] border border-control-line bg-transparent text-brand text-[14px] font-[650] active:bg-press';

// The button's look: an Udhaar entry's own, a row's outlined one, or the usual button in the tone and size asked for.
function buttonLook(tone: 'solid' | 'ghost', size: 'md' | 'small' | 'row' | 'entry'): string {
  if (size === 'entry') return ENTRY;
  if (size === 'row') return ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px]');
  return ui.btn(tone, size);
}

// Opens WhatsApp with a message ready to send; the person picks who gets it there.
export function WhatsAppButton({ text, label, tone = 'ghost', size = 'md' }: Readonly<{ text: string; label?: string; tone?: 'solid' | 'ghost'; size?: 'md' | 'small' | 'row' | 'entry' }>) {
  return (
    <a className={buttonLook(tone, size) + ' inline-flex items-center justify-center text-center no-underline'} href={whatsappLink(text)} target="_blank" rel="noopener noreferrer">{label ?? tr('Share on WhatsApp')}</a>
  );
}
