// Spoken callouts (Web Speech API) for the rear camera mode, where the golfer cannot read the
// screen. iOS only lets a page speak after speech was started inside a user gesture, so unlock()
// speaks an empty utterance in the Start tap. Missing API (some Android WebViews, Firefox without
// voices) is a silent no-op.
import { YD } from '../core/rk4.ts';

type Synth = Pick<SpeechSynthesis, 'speak' | 'cancel'> & { speaking?: boolean };
type UtteranceCtor = new (text: string) => SpeechSynthesisUtterance;

export function shotCallout(s: { carryM: number; offlineM: number; tempo: number }, units: 'yards' | 'metres'): string {
  const k = units === 'yards' ? 1 / YD : 1;
  const unit = units === 'yards' ? 'yards' : 'metres';
  const off = s.offlineM * k;
  const dir = Math.abs(off) < 0.5 ? 'on line' : `${Math.abs(off).toFixed(0)} ${off > 0 ? 'right' : 'left'}`;
  return `${(s.carryM * k).toFixed(0)} ${unit}, ${dir}. Tempo ${s.tempo.toFixed(1)} to 1.`;
}

export class Speaker {
  enabled = true;
  private synth: Synth | null;
  private Utt: UtteranceCtor | null;
  /** last lines said (tests, debug) */
  readonly said: string[] = [];

  constructor(
    synth: Synth | null = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null,
    Utt: UtteranceCtor | null = typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null,
  ) {
    this.synth = synth;
    this.Utt = Utt;
  }

  get available() {
    return !!(this.synth && this.Utt);
  }

  /** Call inside the tap that starts the session. */
  unlock() {
    if (!this.available) return;
    try {
      const u = new this.Utt!('');
      u.volume = 0;
      this.synth!.speak(u);
    } catch {
      /* ignore */
    }
  }

  say(text: string, interrupt = false) {
    if (!this.enabled || !this.available) return;
    try {
      if (interrupt) this.synth!.cancel();
      const u = new this.Utt!(text);
      u.rate = 1.05;
      this.synth!.speak(u);
      this.said.push(text);
      if (this.said.length > 20) this.said.shift();
    } catch {
      /* ignore */
    }
  }
}
