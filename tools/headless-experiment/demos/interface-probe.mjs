import { readFileSync } from 'node:fs';
import { login } from '../login.mjs';
import { createInitialState } from '../initial-state.mjs';
import { decodeInterfaces } from '../interface-components.mjs';
import { createInterfaceObserver } from '../interface-observer.mjs';
import { LOGOUT_BUTTON_COMPONENT } from '../logout.mjs';

const directory = process.argv[2];
if (!directory) throw new Error('VERIFIED_CONFIG_DIRECTORY_REQUIRED');
const components = decodeInterfaces(readFileSync(`${directory}/interface.dat`));
const state = createInitialState();
const interfaces = createInterfaceObserver(components);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let broken = false;
const client = await login({
  account: process.env.RUNEHIVE_EXPERIMENT_ACCOUNT,
  host: process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1',
  deviceId: 487014,
  onPacket(packet) {
    if (packet.broken) {
      broken = true;
      return;
    }
    try {
      state.apply(packet);
      interfaces.apply(packet);
    } catch {
      broken = true;
    }
  },
});
if (client.kind !== 'accepted' || client.staffLevel !== 0) {
  client.socket?.destroy();
  console.log(JSON.stringify({ outcome: 'unknown', reason: 'ordinary-player-login-unavailable' }));
  process.exitCode = 1;
} else {
  const keepalive = setInterval(() => {
    if (!client.socket.destroyed) client.sendKeepalive();
  }, 1000);
  const result = { outcome: 'unknown', reason: 'not-started', journal: {}, skillGuide: {} };
  try {
    await sleep(4000);
    const before = interfaces.snapshot();
    result.position = state.state.position;
    result.assignedTabs = before.tabs;
    const skillRoot = 3917;
    const journalRoot = 638;
    const buttonId = 8671;
    const assigned = (id) => before.tabs.some(([, root]) => root === id);
    const questMembers = interfaces.members(journalRoot);
    const journalLabel = components.get(640);
    const journalTab = before.tabs.find(([, root]) => root === journalRoot)?.[0];
    let journalSelected = false;
    if (!broken && before.main === null && before.side === null && journalTab !== undefined) {
      interfaces.selectTab(journalTab);
      journalSelected = interfaces.snapshot().activeTab === journalTab;
    }
    result.journal = {
      tabAssigned: assigned(journalRoot),
      rootKnown: Boolean(questMembers),
      staticLabelKnown: Boolean(questMembers?.has(640) && journalLabel?.text === 'Quest Journal'),
      dynamicTextUpdated: questMembers
        ? before.updatedText.filter((id) => questMembers.has(id)).length
        : null,
      rootNotHidden: components.get(journalRoot)?.hidden === false,
      // Tab selection is local in the pinned graphical client; no server click is implied.
      localTabSelection: journalSelected ? 'selected' : 'unknown',
      followUpAction: 'not-attempted',
    };
    const members = interfaces.members(skillRoot);
    const button = components.get(buttonId);
    if (broken || !result.position || !assigned(skillRoot) || !members?.has(buttonId)) {
      result.reason = broken ? 'observation-broken' : 'initial-state-or-skill-tab-unknown';
    } else if (before.main !== null || before.side !== null) {
      result.reason = 'modal-interface-present';
    } else if (button?.buttonType !== 1 || button.clientCode !== 0 || !button.buttonText) {
      result.reason = 'skill-button-not-safely-supported';
    } else {
      result.skillGuide = { request: 'one-observed-skill-button', buttonId };
      client.sendButton(buttonId);
      const deadline = performance.now() + 6000;
      while (!broken && performance.now() < deadline && interfaces.snapshot().main === null)
        await sleep(100);
      const after = interfaces.snapshot();
      const root = after.main;
      const guideMembers = root === null ? null : interfaces.members(root);
      const staticLabels = guideMembers
        ? [...guideMembers].filter((id) => Boolean(components.get(id)?.text)).length
        : 0;
      const staticButtons = guideMembers
        ? [...guideMembers].filter((id) => Boolean(components.get(id)?.buttonText)).length
        : 0;
      result.skillGuide = {
        ...result.skillGuide,
        openedRoot: root,
        rootKnown: Boolean(guideMembers),
        staticLabels,
        staticButtons,
        dynamicTextUpdated: guideMembers
          ? after.updatedText.filter((id) => guideMembers.has(id)).length
          : null,
        followUpAction: 'not-attempted',
      };
      result.outcome =
        root !== null && guideMembers && (staticLabels > 0 || staticButtons > 0)
          ? 'skill-guide-observed'
          : 'unknown';
      result.reason = broken ? 'observation-broken' : result.outcome;
      if (broken) result.outcome = 'unknown';
    }
  } finally {
    clearInterval(keepalive);
    if (!client.socket.destroyed) {
      client.sendButton(LOGOUT_BUTTON_COMPONENT);
      await Promise.race([
        new Promise((resolve) => client.socket.once('close', resolve)),
        sleep(3000),
      ]);
      result.logoutClosed = client.socket.destroyed;
      client.socket.destroy();
    }
  }
  console.log(JSON.stringify(result, null, 2));
}
