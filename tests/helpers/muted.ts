// Silent WebKit for the e2e tests: Playwright's WebKit has no mute flag (Chromium gets
// --mute-audio and Firefox media.volume_scale 0 in playwright.config.ts), so this fixture mutes
// the page itself before any app script runs: Web Audio goes through a zero gain, media elements
// play muted and speech is spoken at volume 0. Without it the chime and the callouts play through
// the host's speakers (WSLg).
import { test as base } from '@playwright/test';

export { expect } from '@playwright/test';
export type { Page } from '@playwright/test';

export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    if (browserName === 'webkit') {
      await page.addInitScript(() => {
        const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
        const Base = w.AudioContext ?? w.webkitAudioContext;
        if (Base) {
          class MutedAudioContext extends Base {
            private muteNode?: GainNode;
            get destination(): AudioDestinationNode {
              if (!this.muteNode) {
                this.muteNode = this.createGain();
                this.muteNode.gain.value = 0;
                this.muteNode.connect(super.destination);
              }
              return this.muteNode as unknown as AudioDestinationNode;
            }
          }
          w.AudioContext = MutedAudioContext;
          if (w.webkitAudioContext) w.webkitAudioContext = MutedAudioContext;
        }
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
          this.muted = true;
          return play.call(this);
        };
        if (typeof SpeechSynthesis !== 'undefined') {
          const speak = SpeechSynthesis.prototype.speak;
          SpeechSynthesis.prototype.speak = function (this: SpeechSynthesis, u: SpeechSynthesisUtterance) {
            u.volume = 0;
            return speak.call(this, u);
          };
        }
      });
    }
    await use(page);
  },
});
