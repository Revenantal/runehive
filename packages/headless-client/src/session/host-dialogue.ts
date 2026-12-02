import { encodeButton, encodeContinue, encodeNpcOption } from '../protocol/intent.ts';
import type { OpcodeCipher } from '../protocol/packet-stream.ts';
import type { DialoguePage, DialogueView, InterfaceTracker } from '../state/interfaces.ts';
import type { NpcsView } from '../state/npcs.ts';

/** An NPC as the script saw it: its index and type must still match what the server reports. */
export type NpcTarget = Readonly<{ index: number; type: number }>;
/** The result of one NPC or dialogue request, saying whether anything may have been sent. */
export type DialogueOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
  /** The dialogue page open when the call returned, or null. */
  page: DialoguePage | null;
}>;

/** Session pieces the actions need; none expose credentials or lifecycle control. */
export type DialogueSession = Readonly<{
  npcs(): NpcsView;
  hasUnresolvedMovement(): boolean;
  send(build: (cipher: OpcodeCipher) => Uint8Array, signal: AbortSignal): Promise<void>;
}>;
const pollMs = 100;

/** Performs NPC options and dialogue answers, one at a time, reporting only what it observed. */
export class HostDialogue {
  private readonly session: DialogueSession;
  private readonly tracker: InterfaceTracker;
  private busy = false;
  private humanInput = false;
  private choicePage = -1;

  /** Binds the actions to one session's NPC view and interface tracker. */
  constructor(session: DialogueSession, tracker: InterfaceTracker) {
    this.session = session;
    this.tracker = tracker;
  }

  /** Records that a person acted through this session, so an active request cannot be confirmed. */
  noteHumanInput(): void {
    this.humanInput = true;
  }

  /** Returns the dialogue view. */
  dialogue(): DialogueView {
    return this.tracker.dialogue();
  }

  /** Sends one numbered option for an NPC in view and waits for a dialogue page to open. */
  async interactNpc(
    target: NpcTarget,
    option: number,
    signal: AbortSignal,
  ): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    if (!Number.isInteger(option) || option < 1 || option > 5)
      return this.unsent('option-unavailable');
    const view = this.session.npcs();
    if (view.status !== 'known') return this.unsent('npcs-unavailable');
    const present = view.npcs.some(
      (npc) => target !== null && npc.index === target.index && npc.type === target.type,
    );
    if (!present) return this.unsent('npc-unavailable');
    const before = this.tracker.dialogue().page?.page ?? 0;
    return this.run(
      (cipher) => encodeNpcOption(cipher, target.index, option),
      signal,
      () => {
        const page = this.tracker.dialogue().page;
        return page && page.page !== before ? 'dialogue-opened' : null;
      },
      () => undefined,
    );
  }

  /** Presses the open page's single continue button once and waits for the page to change. */
  async continueDialogue(signal: AbortSignal): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    const page = this.tracker.dialogue().page;
    const component = this.tracker.continueComponent();
    if (!page || component === null) return this.unsent('continue-unavailable');
    return this.run(
      (cipher) => encodeContinue(cipher, component),
      signal,
      () => this.changedFrom(page.page),
      () => this.tracker.markContinued(),
    );
  }

  /** Presses option `number` (from 1) once on the open page and waits for the page to change. */
  async chooseDialogue(number: number, signal: AbortSignal): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    const page = this.tracker.dialogue().page;
    const component = this.tracker.choiceComponent(number);
    if (!page || component === null) return this.unsent('choice-unavailable');
    if (this.choicePage === page.page) return this.unsent('choice-already-sent');
    return this.run(
      (cipher) => encodeButton(cipher, component),
      signal,
      () => this.changedFrom(page.page),
      () => {
        this.choicePage = page.page;
      },
    );
  }

  /** Why a new request cannot start, or null. */
  private refuse(signal: AbortSignal): DialogueOutcome | null {
    if (signal.aborted) return this.unsent('cancelled');
    if (this.busy) return this.unsent('action-in-progress');
    if (this.session.hasUnresolvedMovement()) return this.unsent('movement-unresolved');
    if (this.tracker.dialogue().status !== 'known') return this.unsent('dialogue-unavailable');
    return null;
  }

  /** Reports a page change: a different page opened, or the chat closed. */
  private changedFrom(page: number): string | null {
    const current = this.tracker.dialogue();
    if (current.status !== 'known') return null;
    if (current.page === null) return 'dialogue-closed';
    return current.page.page !== page ? 'dialogue-advanced' : null;
  }

  /** Sends one packet and polls until the observation function reports an outcome. */
  private async run(
    build: (cipher: OpcodeCipher) => Uint8Array,
    signal: AbortSignal,
    observe: () => string | null,
    afterSend: () => void,
  ): Promise<DialogueOutcome> {
    this.busy = true;
    this.humanInput = false;
    try {
      try {
        await this.session.send(build, signal);
      } catch {
        return this.result('unknown', 'send-failed', true);
      }
      afterSend();
      for (;;) {
        if (this.humanInput) return this.result('unknown', 'human-input-observed', true);
        if (this.tracker.dialogue().status === 'stale')
          return this.result('unknown', 'session-lost', true);
        const reason = observe();
        if (reason) return this.result('completed', reason, true);
        if (signal.aborted) return this.result('unknown', 'no-response-observed', true);
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    } finally {
      this.busy = false;
    }
  }

  /** An outcome for a request refused before anything was sent. */
  private unsent(reason: string): DialogueOutcome {
    return this.result('unknown', reason, false);
  }

  /** Builds an outcome with the page currently open. */
  private result(
    status: 'completed' | 'unknown',
    reason: string,
    requestSent: boolean,
  ): DialogueOutcome {
    return { status, reason, requestSent, page: this.tracker.dialogue().page };
  }
}
