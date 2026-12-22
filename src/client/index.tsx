import { createRoot } from "react-dom/client";
import { usePartySocket } from "partysocket/react";
import React, { useState, useRef } from "react";
// HiveGB video preview test
function App() {
  const [status, setStatus] = useState("Press Start to connect");
  const [active, setActive] = useState(false);
  const [matched, setMatched] = useState(false);
  const [adult, setAdult] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [text, setText] = useState("");

  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const peer = useRef<RTCPeerConnection | null>(null);
  const session = useRef("");
  const candidates = useRef<RTCIceCandidateInit[]>([]);
  const running = useRef(false);
  const generation = useRef(0);
  const queue = useRef(Promise.resolve());

  const socket = usePartySocket({
    party: "chat",
    room: "hivegb-lobby",

    onClose() {
      resetPeer();
      running.current = false;
      generation.current++;
      releaseCamera();
      setActive(false);
      setStatus("Disconnected. Press Start to reconnect.");
    },

    onMessage(evt) {
      queue.current = queue.current.then(async () => {
        const data = JSON.parse(evt.data as string);

        if (!running.current) return;

        if (data.type === "waiting") {
          setStatus("Looking for a partner...");
        }

        if (data.type === "matched") {
          resetPeer();

          session.current = data.session;
          setMatched(true);
          setMessages([]);
          setStatus("Connecting video...");

          const pc = new RTCPeerConnection({
            iceServers: [
              { urls: "stun:stun.l.google.com:19302" }
            ]
          });

          peer.current = pc;
          const currentSession = session.current;

          stream.current?.getTracks().forEach(track => {
            pc.addTrack(track, stream.current!);
          });

          pc.ontrack = event => {
            if (peer.current !== pc) return;
            if (remoteVideo.current) {
              remoteVideo.current.srcObject = event.streams[0];
            }
          };

          pc.onicecandidate = event => {
            if (event.candidate && peer.current === pc) {
              send({
                type: "candidate",
                session: currentSession,
                signal: event.candidate.toJSON()
              });
            }
          };

          pc.onconnectionstatechange = () => {
            if (peer.current !== pc) return;

            if (pc.connectionState === "connected") {
              setStatus("Connected!");
            }

            if (pc.connectionState === "failed") {
              setStatus("Video connection failed. Press Next.");
            }
          };

          if (data.initiator) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);

            if (peer.current !== pc) return;

            send({
              type: "offer",
              session: currentSession,
              signal: pc.localDescription
            });
          }
        }

        if (data.type === "partner-left") {
          resetPeer();
          setStatus("Partner left. Press Next.");
        }

        if (data.session !== session.current) return;

        const pc = peer.current;

        if (data.type === "offer" && pc) {
          await pc.setRemoteDescription(data.signal);
          await flushCandidates(pc);

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          if (peer.current !== pc) return;

          send({
            type: "answer",
            session: session.current,
            signal: pc.localDescription
          });
        }

        if (data.type === "answer" && pc) {
          await pc.setRemoteDescription(data.signal);
          await flushCandidates(pc);
        }

        if (data.type === "candidate" && pc) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(data.signal);
          } else {
            candidates.current.push(data.signal);
          }
        }

        if (data.type === "chat" && matchedSession()) {
          setMessages(old => [...old, "Partner: " + data.content]);
        }
      }).catch(() => {
        if (running.current) {
          setStatus("Connection problem. Press Next.");
        }
      });
    }
  });

  function matchedSession() {
    return Boolean(session.current);
  }

  function send(data: object) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(data));
    }
  }

  async function flushCandidates(pc: RTCPeerConnection) {
    const pending = candidates.current.splice(0);
    for (const candidate of pending) {
      await pc.addIceCandidate(candidate);
    }
  }

  function resetPeer() {
    const pc = peer.current;
    peer.current = null;
    pc?.close();
    session.current = "";
    candidates.current = [];
    setMatched(false);
    setMessages([]);

    if (remoteVideo.current) {
      remoteVideo.current.srcObject = null;
    }
  }

  function releaseCamera() {
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;

    if (localVideo.current) {
      localVideo.current.srcObject = null;
    }
  }

  async function start() {
    if (!adult || running.current) return;

    if (socket.readyState !== WebSocket.OPEN) {
      setStatus("Server not connected. Try again.");
      return;
    }

    running.current = true;
    const attempt = ++generation.current;
    setActive(true);
    setStatus("Requesting camera and microphone...");

    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
      });

      if (attempt !== generation.current || !running.current) {
        media.getTracks().forEach(track => track.stop());
        return;
      }

      stream.current = media;

      if (localVideo.current) {
        localVideo.current.srcObject = media;
      }

      setStatus("Looking for a partner...");
      send({ type: "start" });
    } catch {
      if (attempt !== generation.current) return;

      running.current = false;
      setActive(false);
      setStatus("Please allow camera and microphone access.");
    }
  }

  function next() {
    if (!running.current || !stream.current) return;
    resetPeer();
    setStatus("Looking for another partner...");
    send({ type: "next" });
  }

  function stop() {
    running.current = false;
    generation.current++;
    send({ type: "stop" });
    resetPeer();
    releaseCamera();
    setActive(false);
    setStatus("Disconnected");
  }

  function sendChat(e: React.FormEvent) {
    e.preventDefault();

    const content = text.trim();

    if (!content || !session.current) return;

    send({
      type: "chat",
      session: session.current,
      content
    });

    setMessages(old => [...old, "You: " + content]);
    setText("");
  }

  return (
    <main className="hive">
      <style>{`
        body {
          margin: 0;
          background: #101010;
          color: white;
          font-family: Arial, sans-serif;
        }

        .hive {
          max-width: 1100px;
          margin: auto;
          padding: 20px;
          text-align: center;
        }

        .hive h1 {
          color: #ffca28;
          font-size: 42px;
          margin: 10px;
        }

        .videos {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          margin: 20px 0;
        }

        .video-box {
          background: #202020;
          border-radius: 12px;
          overflow: hidden;
          padding: 8px;
        }

        .hive video {
          width: 100%;
          aspect-ratio: 4 / 3;
          object-fit: contain;
          background: black;
          border-radius: 8px;
        }

        .controls {
          display: flex;
          justify-content: center;
          flex-wrap: wrap;
          gap: 10px;
          margin: 20px 0;
        }

        .hive button {
          border: none;
          border-radius: 8px;
          padding: 10px 24px;
          height: auto;
          font-size: 16px;
          font-weight: bold;
          cursor: pointer;
          color: #111;
        }

        .hive button:disabled {
          opacity: 0.4;
          cursor: default;
        }

        .start { background: #4caf50; }
        .next { background: #ffca28; }
        .stop { background: #ef5350; }

        .chatbox {
          background: #202020;
          border-radius: 12px;
          padding: 15px;
          text-align: left;
        }

        .messages {
          height: 140px;
          overflow-y: auto;
          overflow-wrap: anywhere;
        }

        .hive input[type="text"] {
          box-sizing: border-box;
          width: 100%;
          color: #111;
          background: white;
          padding: 10px;
        }

        .hive label {
          display: block;
          margin: 15px 0;
        }

        @media (max-width: 600px) {
          .hive { padding: 10px; }
          .videos { grid-template-columns: 1fr; }
          .hive h1 { font-size: 32px; }
        }
      `}</style>

      <h1>HiveGB</h1>
      <p>Meet. Connect. Talk.</p>
      <p>Private test prototype — invited adults only</p>

      <label>
        <input
          type="checkbox"
          checked={adult}
          disabled={active}
          onChange={e => setAdult(e.target.checked)}
        />
        {" "}I confirm I am 18 or older.
      </label>

      <div className="videos">
        <div className="video-box">
          <video ref={remoteVideo} autoPlay playsInline controls />
          <p>Your partner</p>
        </div>

        <div className="video-box">
          <video ref={localVideo} autoPlay playsInline muted />
          <p>You</p>
        </div>
      </div>

      <p role="status">{status}</p>

      <div className="controls">
        <button className="start" onClick={start}
          disabled={active || !adult}>
          Start
        </button>

        <button className="next" onClick={next}
          disabled={!active}>
          Next
        </button>

        <button className="stop" onClick={stop}
          disabled={!active}>
          Stop
        </button>
      </div>

      <div className="chatbox">
        <div className="messages">
          {messages.map((message, index) => (
            <p key={index}>{message}</p>
          ))}
        </div>

        <form onSubmit={sendChat}>
          <input
            type="text"
            placeholder="Type a message..."
            value={text}
            maxLength={2000}
            disabled={!matched}
            onChange={e => setText(e.target.value)}
          />

          <button className="next" disabled={!matched}>
            Send
          </button>
        </form>
      </div>

      <p>Be respectful. Never share personal information.</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
