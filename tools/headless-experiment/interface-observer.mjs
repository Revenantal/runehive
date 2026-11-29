/** Tracks a bounded subset of ordinary-client interface updates for the UI investigation. */
export function createInterfaceObserver(components) {
  const tabs = new Map();
  const updatedText = new Set();
  let main = null;
  let side = null;
  let activeTab = null;
  let revision = 0;
  return {
    /** Records a supported packet, rejecting malformed data rather than inventing state. */
    apply(packet) {
      const p = packet.payload;
      if (packet.name === 'IF_SETTAB') {
        if (p.length !== 3) throw new Error('INVALID_TAB_PACKET');
        const id = p.readUInt16BE(0);
        tabs.set(p[2], id === 65535 ? null : id);
        revision++;
      } else if (packet.name === 'IF_SETTAB_ACTIVE') {
        if (p.length !== 1) throw new Error('INVALID_ACTIVE_TAB_PACKET');
        activeTab = p[0];
        revision++;
      } else if (packet.name === 'IF_OPENMAIN_SIDE') {
        if (p.length !== 4) throw new Error('INVALID_INTERFACE_PACKET');
        main = p.readUInt16BE(0);
        side = p.readUInt16BE(2);
        revision++;
      } else if (packet.name === 'IF_OPENMAIN' || packet.name === 'IF_OPENSIDE') {
        if (p.length !== 2) throw new Error('INVALID_INTERFACE_PACKET');
        const id = p.readUInt16BE(0);
        if (packet.name === 'IF_OPENMAIN') {
          main = id;
          side = null;
        } else {
          side = id;
          main = null;
        }
        revision++;
      } else if (packet.name === 'IF_CLOSE') {
        if (p.length !== 0) throw new Error('INVALID_CLOSE_PACKET');
        main = null;
        side = null;
        revision++;
      } else if (packet.name === 'IF_SETTEXT') {
        if (p.length < 3 || p[p.length - 1] !== 10) throw new Error('INVALID_INTERFACE_TEXT');
        updatedText.add(p.readUInt16BE(0));
        revision++;
      }
    },
    /** Selects an assigned tab locally, as the ordinary client's icon handler does. */
    selectTab(tab) {
      if (!tabs.has(tab) || tabs.get(tab) === null || side !== null)
        throw new Error('TAB_NOT_AVAILABLE');
      activeTab = tab;
      revision++;
    },
    /** Reports interface identities and text-update identities, not potentially private text. */
    snapshot() {
      return {
        tabs: [...tabs.entries()],
        activeTab,
        main,
        side,
        updatedText: [...updatedText],
        revision,
      };
    },
    /** Lists a known interface's descendants; null means the root is unavailable. */
    members(id) {
      if (!components.has(id)) return null;
      const result = new Set();
      /** Walks a known component tree without revisiting cycles. */
      function visit(componentId) {
        if (result.has(componentId) || !components.has(componentId)) return;
        result.add(componentId);
        components.get(componentId).children.forEach(visit);
      }
      visit(id);
      return result;
    },
  };
}
