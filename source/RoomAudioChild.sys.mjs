export class VelaRoomAudioChild extends JSWindowActorChild {
  receiveMessage({name,data}) {
    const doc = this.document;
    if (name !== "Sync" || this.browsingContext.parent || !doc.nodePrincipal.isNullPrincipal ||
        !doc.documentURI.startsWith("data:text/html;charset=utf-8,")) return "error";
    const root = doc.documentElement;
    if (!root?.dataset.status) return "loading";
    if (data && (!/^\/[a-z0-9_-]{1,120}\/[a-z0-9_-]{1,200}$/i.test(data.path) ||
        !Number.isFinite(data.time) || data.time < 0 || data.time > 86400 ||
        typeof data.playing !== "boolean")) return "error";
    root.dataset.state = JSON.stringify(data);
    doc.dispatchEvent(new this.contentWindow.Event("vela-sync"));
    const status = root.dataset.status;
    return ["idle","loading","blocked","ok"].includes(status) ? status : "error";
  }
}
