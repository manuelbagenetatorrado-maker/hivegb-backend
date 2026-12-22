
import {
  type Connection,
  Server,
  type WSMessage,
  routePartykitRequest,
} from "partyserver";

export class Chat extends Server<Env> {
  static options = { hibernate: false };

  waiting = new Set<string>();
  partners = new Map<string, string>();
  sessions = new Map<string, string>();

  sendTo(id: string, data: object) {
    this.getConnection(id)?.send(JSON.stringify(data));
  }

  onConnect(connection: Connection) {
    connection.send(JSON.stringify({
      type: "ready"
    }));
  }

  disconnect(id: string) {
    this.waiting.delete(id);

    const partner = this.partners.get(id);

    this.partners.delete(id);
    this.sessions.delete(id);

    if (partner) {
      this.partners.delete(partner);
      this.sessions.delete(partner);

      this.sendTo(partner, {
        type: "partner-left"
      });
    }
  }

  findPartner(connection: Connection) {
    const id = connection.id;

    this.disconnect(id);

    for (const other of this.waiting) {
      if (other === id) continue;

      this.waiting.delete(other);

      if (!this.getConnection(other)) continue;

      const session = crypto.randomUUID();

      this.partners.set(id, other);
      this.partners.set(other, id);

      this.sessions.set(id, session);
      this.sessions.set(other, session);

      this.sendTo(other, {
        type: "matched",
        session,
        initiator: false
      });

      this.sendTo(id, {
        type: "matched",
        session,
        initiator: true
      });

      return;
    }

    this.waiting.add(id);

    this.sendTo(id, {
      type: "waiting"
    });
  }

  onMessage(connection: Connection, raw: WSMessage) {
    if (typeof raw !== "string") return;
    if (raw.length > 65536) return;

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (!data || typeof data !== "object") return;

    const id = connection.id;

    switch (data.type) {
      case "start":
      case "next":
        this.findPartner(connection);
        break;

      case "stop":
        this.disconnect(id);
        this.sendTo(id, { type: "stopped" });
        break;

      case "offer":
      case "answer":
      case "candidate":
      case "chat": {
        const partner = this.partners.get(id);
        const session = this.sessions.get(id);

        if (!partner || !session) return;
        if (data.session !== session) return;

        if (data.type === "chat") {
          if (typeof data.content !== "string") return;
          if (data.content.length > 2000) return;
        }

        this.sendTo(partner, {
          type: data.type,
          session,
          signal: data.signal,
          content: data.content
        });

        break;
      }
    }
  }

  onClose(connection: Connection) {
    this.disconnect(connection.id);
  }

  onError(connection: Connection) {
    this.disconnect(connection.id);
  }
}

export default {
  async fetch(request, env) {
    return (
      (await routePartykitRequest(request, { ...env })) ||
      env.ASSETS.fetch(request)
    );
  },
} satisfies ExportedHandler<Env>;
