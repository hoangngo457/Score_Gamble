import React, { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const seed = {
  members: [],
  sessions: [
    {
      id: "s1",
      name: "Phiên hiện tại",
      createdAt: new Date().toISOString(),
      participantIds: [],
      rows: [],
    },
  ],
  activeSessionId: "s1",
  theme: "light",
};
const normalizeState = (state) => {
  const members = (state.members || []).map((member) => ({
    ...member,
    active: member.active ?? true,
  }));
  const sessions = (state.sessions || []).map((session) => {
    const oldRows = session.rows || [];
    const legacyRoster = [
      ...new Set(
        oldRows.flatMap((row) =>
          Array.isArray(row.participants)
            ? row.participants
            : members
                .filter((member) => !(row.absent || []).includes(member.id))
                .map((member) => member.id),
        ),
      ),
    ];
    const participantIds = Array.isArray(session.participantIds)
      ? session.participantIds
      : oldRows.length
        ? legacyRoster
        : members.filter((member) => member.active).map((member) => member.id);
    const rows = oldRows.map((row) => {
      const { absent, participants, balancingId, ...cleanRow } = row;
      const entered = Array.isArray(row.entered)
        ? row.entered
        : (row.participants || participantIds).filter(
            (id) =>
              !(row.absent || []).includes(id) && row.scores?.[id] != null,
          );
      return {
        ...cleanRow,
        scores: { ...row.scores },
        entered,
        autoId: row.autoId,
        finalized: row.finalized ?? Object.keys(row.scores || {}).length > 0,
      };
    });
    return { ...session, participantIds, rows };
  });
  return { ...state, members, sessions };
};
const fetchAllRoomRows = async (client, table, roomId, orderColumns) => {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    let query = client.from(table).select("*").eq("room_id", roomId);
    for (const column of orderColumns) query = query.order(column);
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return { data: rows, error: null };
};

const stateFromNormalizedRows = (
  members,
  sessions,
  rounds,
  scoreRows,
  theme,
) => {
  const entriesByRound = new Map();
  scoreRows.forEach((entry) => {
    const entries = entriesByRound.get(entry.round_id) || [];
    entries.push(entry);
    entriesByRound.set(entry.round_id, entries);
  });
  const normalizedSessions = sessions.map((session) => ({
    id: session.id,
    name: session.name,
    createdAt: session.created_at,
    participantIds: [],
    rows: rounds
      .filter((round) => round.session_id === session.id)
      .sort((a, b) => a.round_no - b.round_no)
      .map((round) => {
        const entries = entriesByRound.get(round.id) || [];
        return {
          id: round.id,
          scores: Object.fromEntries(
            entries.map((entry) => [
              entry.member_id,
              entry.entered ||
              round.finalized ||
              round.auto_member_id === entry.member_id
                ? Number(entry.score)
                : "",
            ]),
          ),
          entered: entries
            .filter((entry) => entry.entered)
            .map((entry) => entry.member_id),
          participantIds: entries.map((entry) => entry.member_id),
          autoId: round.auto_member_id || undefined,
          finalized: Boolean(round.finalized),
          isZeroSum: Boolean(round.is_zero_sum),
          roundNo: round.round_no,
        };
      }),
  }));
  const activeSession =
    normalizedSessions.find(
      (session) =>
        sessions.find((item) => item.id === session.id)?.ended_at == null,
    ) || normalizedSessions.at(-1);
  return {
    members: members.map((member) => ({
      id: member.id,
      name: member.name,
      color: member.color,
      active: Boolean(member.active),
      sortOrder: member.sort_order,
    })),
    sessions: normalizedSessions,
    activeSessionId: activeSession?.id,
    theme,
  };
};
const readStore = () => {
  try {
    const x = JSON.parse(localStorage.getItem("diem-chung-v1"));
    return x?.members && x?.sessions ? normalizeState(x) : seed;
  } catch {
    return seed;
  }
};
const uid = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const fmt = (n) => (n > 0 ? `+${n}` : `${n}`);
const total = (rows, id) =>
  rows.reduce((sum, row) => sum + (Number(row.scores[id]) || 0), 0);
const shortDate = (value) =>
  new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" }).format(
    new Date(value),
  );

function Icon({ name, size = 20 }) {
  const paths = {
    chart: (
      <>
        <path d="M3 3v18h18" />
        <path d="m7 14 4-4 4 4 6-7" />
      </>
    ),
    score: (
      <>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 7h8M8 11h2m4 0h2m-8 4h2m4 0h2m-8 3h2" />
      </>
    ),
    users: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </>
    ),
    reset: (
      <>
        <path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" />
        <path d="M3 3v5h5" />
      </>
    ),
    close: <path d="m18 6-12 12M6 6l12 12" />,
    plus: <path d="M12 5v14m-7-7h14" />,
    chevron: <path d="m6 9 6 6 6-6" />,
    back: (
      <>
        <path d="m15 18-6-6 6-6" />
        <path d="M9 12h12" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    warning: (
      <>
        <path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4m0 4h.01" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path
          d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.8-.6a7.7 7.7 0 0 1-1.4.8l-.4 1.9h-2.8l-.4-1.9a7.7 7.7 0 0 1-1.4-.8l-1.8.6-1.4-2.4 1.4-1.1a7.4 7.4 0 0 1 0-1.6L8.1 10.4 9.5 8l1.8.6a7.7 7.7 0 0 1 1.4-.8l.4-1.9h2.8l.4 1.9a7.7 7.7 0 0 1 1.4.8l1.8-.6 1.4 2.4-1.4 1.1a7.4 7.4 0 0 1 0 1.6Z"
          transform="translate(-1 -1)"
        />
      </>
    ),
    dots: (
      <>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function Sparkline({ rows, members }) {
  const [selectedMemberId, setSelectedMemberId] = useState(null);
  const [hoverIndex, setHoverIndex] = useState(null);
  const [hoverPosition, setHoverPosition] = useState({ x: 0, y: 0 });

  const [zoom, setZoom] = useState({
    start: 0,
    end: Math.max(1, rows.length - 1),
  });

  useEffect(() => {
    setZoom({ start: 0, end: Math.max(1, rows.length - 1) });
    setHoverIndex(null);
  }, [rows.length]);

  const [dragStart, setDragStart] = useState(null);

  const series = members.map((member) => {
    let running = 0;

    return {
      member,
      values: rows.map(
        (row) => (running += Number(row.scores?.[member.id]) || 0),
      ),
    };
  });

  // Nếu chưa chọn thành viên thì hiển thị tất cả
  const visibleSeries =
    selectedMemberId === null
      ? series
      : series.filter(({ member }) => member.id === selectedMemberId);

  const allValues = visibleSeries.flatMap((line) => line.values);

  const min = Math.min(0, ...allValues);
  const max = Math.max(0, ...allValues);
  const span = Math.max(1, max - min);

  const xAt = (index) =>
    28 + ((index - zoom.start) / Math.max(1, zoom.end - zoom.start)) * 544;

  const yAt = (value) => 156 - ((value - min) / span) * 126;

  const handleWheel = (e) => {
    e.preventDefault();

    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * 600;

    const ratio = Math.max(0, Math.min(1, (mouseX - 28) / 544));

    setZoom((prev) => {
      const currentRange = prev.end - prev.start;
      const minRange = Math.min(2, Math.max(1, rows.length - 1));

      const factor = e.deltaY < 0 ? 0.8 : 1.25;
      const newRange = Math.max(
        minRange,
        Math.min(rows.length - 1, currentRange * factor),
      );

      const anchor = prev.start + currentRange * ratio;

      let start = anchor - newRange * ratio;
      let end = start + newRange;

      if (start < 0) {
        start = 0;
        end = newRange;
      }

      if (end > rows.length - 1) {
        end = rows.length - 1;
        start = end - newRange;
      }

      return { start, end };
    });
  };

  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <button
          type="button"
          className={`legend-item ${selectedMemberId === null ? "active" : ""}`}
          onClick={() => setSelectedMemberId(null)}
        >
          Tất cả
        </button>

        {members.map((member) => {
          const selected = selectedMemberId === member.id;

          return (
            <button
              type="button"
              key={member.id}
              className={`legend-item ${selected ? "active" : ""}`}
              onClick={() => setSelectedMemberId(selected ? null : member.id)}
            >
              <i
                style={{
                  backgroundColor: member.color,
                }}
              />
              {member.name}
            </button>
          );
        })}
      </div>

      <div className="chart-box">
        <div className="chart-y">
          <span>{max}</span>
          <span>{Math.round((min + max) / 2)}</span>
          <span>{min}</span>
        </div>

        <svg
          className="chart"
          viewBox="0 0 600 180"
          preserveAspectRatio="none"
          role="img"
          aria-label="Biểu đồ tổng điểm của các thành viên theo lượt ghi"
          onWheel={handleWheel}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();

            const x = ((e.clientX - rect.left) / rect.width) * 600;

            const index = Math.round(
              ((x - 28) / 544) * Math.max(1, rows.length - 1),
            );

            setHoverIndex(Math.max(0, Math.min(rows.length - 1, index)));

            setHoverPosition({
              x: e.clientX - rect.left,
              y: e.clientY - rect.top,
            });
          }}
          onMouseLeave={() => setHoverIndex(null)}
        >
          {[30, 93, 156].map((y) => (
            <line
              key={y}
              x1="20"
              x2="585"
              y1={y}
              y2={y}
              className="grid-line"
            />
          ))}

          {hoverIndex !== null && rows.length > 0 && (
            <line
              x1={xAt(hoverIndex)}
              x2={xAt(hoverIndex)}
              y1="30"
              y2="156"
              // stroke="#94a3b8"
              // strokeDasharray="4 4"
              // strokeWidth="1"
            />
          )}

          {visibleSeries.map(({ member, values }) => {
            const coords = values.map((value, index) => ({
              x: xAt(index),
              y: yAt(value),
            }));

            const line = coords
              .map((point) => `${point.x},${point.y}`)
              .join(" ");

            return (
              <g key={member.id}>
                {coords.length > 1 && (
                  <polyline
                    points={line}
                    fill="none"
                    stroke={member.color}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {coords.map((point, index) => (
                  <circle
                    key={`${member.id}-${index}`}
                    cx={point.x}
                    cy={point.y}
                    r="1.2"
                    fill="var(--surface)"
                    stroke={member.color}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {hoverIndex !== null && values[hoverIndex] !== undefined && (
                  <circle
                    cx={xAt(hoverIndex)}
                    cy={yAt(values[hoverIndex])}
                    r="5"
                    fill={member.color}
                    stroke="white"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}
        </svg>
        {hoverIndex !== null && rows.length > 0 && (
          <div
            className="chart-tooltip"
            style={{
              left: hoverPosition.x,
              top: hoverPosition.y,
            }}
          >
            <b>Lượt {rows[hoverIndex]?.roundNo || hoverIndex + 1}</b>

            {visibleSeries.map(({ member, values }) => (
              <div key={member.id} className="tooltip-item">
                <i style={{ backgroundColor: member.color }} />
                <span>{member.name}</span>
                <b>{fmt(values[hoverIndex])}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function App() {
  const [data, setData] = useState(readStore);
  const [page, setPage] = useState("score");
  const [menu, setMenu] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memberModal, setMemberModal] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [selectedSession, setSelectedSession] = useState("");
  const [saved, setSaved] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const [settlement, setSettlement] = useState(null);
  const [cellDrafts, setCellDrafts] = useState({});
  const [participantWarning, setParticipantWarning] = useState("");
  const [room, setRoom] = useState(
    () =>
      new URLSearchParams(location.search).get("room") ||
      localStorage.getItem("diem-chung-room") ||
      "",
  );
  const [remote, setRemote] = useState({
    status: "local",
    client: null,
    roomId: null,
  });
  const [roomModal, setRoomModal] = useState(false);
  const [roomDraft, setRoomDraft] = useState("");
  const [roomError, setRoomError] = useState("");
  const [copied, setCopied] = useState(false);
  const pendingWrites = useRef(0);
  const writeQueue = useRef(Promise.resolve());
  const pageInitialized = useRef(false);
  const current =
    data.sessions.find((s) => s.id === data.activeSessionId) ||
    data.sessions.at(-1);
  const viewed =
    data.sessions.find((s) => s.id === (selectedSession || current?.id)) ||
    current;
  function isMissingRoomError(error) {
    return /room not found|không tìm thấy phòng/i.test(error?.message || "");
  }
  function clearMissingRoom(code) {
    localStorage.removeItem("diem-chung-room");
    const pageUrl = new URL(window.location.href);
    if (
      pageUrl.searchParams.get("room")?.toUpperCase() === code?.toUpperCase()
    ) {
      pageUrl.searchParams.delete("room");
      window.history.replaceState({}, "", pageUrl);
    }
    setRoom("");
    setRemote({ status: "local", client: null, roomId: null });
    setRoomDraft("");
    setRoomError(
      "Phòng này không còn tồn tại. Nhập mã khác hoặc tạo phòng mới.",
    );
    setRoomModal(true);
  }
  // A round's participantIds are a snapshot taken when the round is created.
  const roundMembers = data.members.filter((member) => member.active);
  // The scoring sheet only renders members currently enabled in member management.
  // The round snapshot still includes anyone who was active when that round began.
  const visibleScoreMembers = roundMembers;
  function participantsForRound(row) {
    const snapshot =
      row.participantIds || roundMembers.map((member) => member.id);
    const activeIds = new Set(roundMembers.map((member) => member.id));
    return snapshot.filter((id) => activeIds.has(id));
  }
  function removeInactiveFromOpenRound(row, activeIds) {
    const snapshot =
      row.participantIds || roundMembers.map((member) => member.id);
    const participants = snapshot.filter((id) => activeIds.has(id));
    const entered = (row.entered || []).filter((id) =>
      participants.includes(id),
    );
    const scores = { ...row.scores };
    snapshot
      .filter((id) => !participants.includes(id))
      .forEach((id) => {
        scores[id] = 0;
      });
    const missing = participants.filter((id) => !entered.includes(id));
    let autoId;
    if (
      participants.length >= 2 &&
      entered.length === participants.length - 1 &&
      missing.length === 1
    ) {
      autoId = missing[0];
      scores[autoId] = -entered.reduce(
        (sum, id) => sum + (Number(scores[id]) || 0),
        0,
      );
    } else {
      missing.forEach((id) => {
        scores[id] = "";
      });
    }
    const sum = participants.reduce(
      (value, id) => value + (Number(scores[id]) || 0),
      0,
    );
    return {
      ...row,
      entered,
      scores,
      autoId,
      finalized: false,
      isZeroSum: sum === 0,
    };
  }
  const roomIsReady =
    remote.status === "connected" && remote.client && remote.roomId;

  function enqueueWrite(task) {
    if (!roomIsReady) return Promise.resolve();
    pendingWrites.current += 1;
    setSaved(false);
    setRemote((state) => ({ ...state, error: undefined }));
    const run = writeQueue.current.then(async () => {
      const result = await task(remote.client, remote.roomId);
      if (result?.error) throw result.error;
      return result;
    });
    writeQueue.current = run.then(
      () => {
        pendingWrites.current = Math.max(0, pendingWrites.current - 1);
        if (pendingWrites.current === 0) setSaved(true);
      },
      (error) => {
        setRemote((state) => ({ ...state, error: error.message }));
        setSaved(false);
        pendingWrites.current = Math.max(0, pendingWrites.current - 1);
        if (pendingWrites.current === 0) setSaved(false);
      },
    );
    return run.catch(() => null);
  }

  useEffect(() => {
    localStorage.setItem("diem-chung-v1", JSON.stringify(data));
  }, [data]);
  useEffect(() => {
    const storedPage = sessionStorage.getItem("diem-chung-page");
    if (!pageInitialized.current) {
      if (["score", "stats", "members"].includes(storedPage))
        setPage(storedPage);
      pageInitialized.current = true;
    }
  }, []);
  useEffect(() => {
    if (pageInitialized.current)
      sessionStorage.setItem("diem-chung-page", page);
  }, [page]);
  useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL,
      key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key || !room) {
      setRemote({ status: "local", client: null, roomId: null });
      return;
    }
    let alive = true;
    const client = createClient(url, key);
    (async () => {
      try {
        const { data: auth } = await client.auth.getSession();
        if (!auth.session) {
          const { error } = await client.auth.signInAnonymously();
          if (error) throw error;
        }
        const { data: joined, error: joinError } = await client.rpc(
          "join_room",
          { p_code: room },
        );
        if (joinError) throw joinError;
        const membership = Array.isArray(joined) ? joined[0] : joined;
        if (!membership?.room_id)
          throw new Error("Không tìm thấy phòng này. Kiểm tra lại mã phòng.");
        if (!alive) return;
        setRemote({ status: "loading", client, roomId: membership.room_id });
        const [memberResult, sessionResult, roundResult, scoreResult] =
          await Promise.all([
            fetchAllRoomRows(client, "score_members", membership.room_id, ["sort_order", "id"]),
            fetchAllRoomRows(client, "score_sessions", membership.room_id, ["created_at", "id"]),
            fetchAllRoomRows(client, "score_rounds", membership.room_id, ["session_id", "round_no", "id"]),
            fetchAllRoomRows(client, "round_scores", membership.room_id, ["round_id", "member_id"]),
          ]);
        const loadError =
          memberResult.error ||
          sessionResult.error ||
          roundResult.error ||
          scoreResult.error;
        if (loadError) throw loadError;
        if (alive) {
          setData((local) =>
            stateFromNormalizedRows(
              memberResult.data || [],
              sessionResult.data || [],
              roundResult.data || [],
              scoreResult.data || [],
              local.theme,
            ),
          );
          setSaved(true);
        }
        if (alive)
          setRemote({
            status: "connected",
            client,
            roomId: membership.room_id,
            realtimeStatus: "connecting",
          });
      } catch (error) {
        if (alive && isMissingRoomError(error)) {
          clearMissingRoom(room);
          return;
        }
        if (alive)
          setRemote({
            status: "error",
            client: null,
            roomId: null,
            error: error.message,
          });
      }
    })();
    return () => {
      alive = false;
    };
  }, [room]);
  useEffect(() => {
    if (remote.status !== "connected" || !remote.client || !remote.roomId)
      return;
    let active = true;
    const client = remote.client;
    const roomId = remote.roomId;
    const channel = client.channel(`score-room-${roomId}`);
    ["score_members", "score_sessions", "score_rounds", "round_scores"].forEach(
      (table) => {
        channel.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table,
            filter: `room_id=eq.${roomId}`,
          },
          (payload) => {
            const row = payload.new || payload.old;
            if (!row) return;
            if (table === "score_sessions" && row.ended_at == null) {
              setPage("score");
              setSelectedSession("");
            }
            setData((current) => {
              if (table === "score_members") {
                if (payload.eventType === "DELETE")
                  return {
                    ...current,
                    members: current.members.filter((m) => m.id !== row.id),
                  };
                const member = {
                  id: row.id,
                  name: row.name,
                  color: row.color,
                  active: row.active,
                  sortOrder: row.sort_order,
                };
                const exists = current.members.some((m) => m.id === member.id);
                return {
                  ...current,
                  members: exists
                    ? current.members.map((m) =>
                        m.id === member.id ? member : m,
                      )
                    : [...current.members, member].sort(
                        (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0),
                      ),
                };
              }
              if (table === "score_sessions") {
                const exists = current.sessions.some((s) => s.id === row.id);
                const session = {
                  id: row.id,
                  name: row.name,
                  createdAt: row.created_at,
                  endedAt: row.ended_at,
                  participantIds: [],
                  rows: [],
                };
                return {
                  ...current,
                  sessions: exists
                    ? current.sessions.map((s) =>
                        s.id === row.id
                          ? { ...s, ...session, rows: s.rows }
                          : s,
                      )
                    : [...current.sessions, session],
                  activeSessionId: row.ended_at == null ? row.id : current.activeSessionId,
                };
              }
              if (table === "score_rounds") {
                const updated = current.sessions.map((s) => {
                  if (s.id !== row.session_id) return s;
                  const exists = s.rows.some((r) => r.id === row.id);
                  const round = {
                    id: row.id,
                    roundNo: row.round_no,
                    scores: {},
                    entered: [],
                    participantIds: [],
                    autoId: row.auto_member_id || undefined,
                    finalized: Boolean(row.finalized),
                    isZeroSum: Boolean(row.is_zero_sum),
                  };
                  return {
                    ...s,
                    rows: exists
                      ? s.rows.map((r) =>
                          r.id === row.id
                            ? {
                                ...r,
                                ...round,
                                scores: r.scores,
                                entered: r.entered,
                                participantIds: r.participantIds,
                              }
                            : r,
                        )
                      : [...s.rows, round].sort(
                          (a, b) => (a.roundNo || 0) - (b.roundNo || 0),
                        ),
                  };
                });
                return { ...current, sessions: updated };
              }
              const updated = current.sessions.map((s) => ({
                ...s,
                rows: s.rows.map((r) => {
                  if (r.id !== row.round_id) return r;
                  const participantIds = new Set(r.participantIds || []);
                  participantIds.add(row.member_id);
                  const entered = new Set(r.entered || []);
                  if (row.entered) entered.add(row.member_id);
                  else entered.delete(row.member_id);
                  return {
                    ...r,
                    participantIds: [...participantIds],
                    entered: [...entered],
                    scores: {
                      ...r.scores,
                      [row.member_id]:
                        row.entered ||
                        r.finalized ||
                        r.autoId === row.member_id ||
                        Number(row.score) !== 0
                          ? Number(row.score)
                          : "",
                    },
                  };
                }),
              }));
              return { ...current, sessions: updated };
            });
          },
        );
      },
    );
    channel.subscribe((status, error) => {
      if (!active) return;
      if (status === "SUBSCRIBED") {
        setRemote((state) =>
          state.roomId === roomId
            ? {
                ...state,
                realtimeStatus: "connected",
                realtimeError: undefined,
              }
            : state,
        );
      } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
        setRemote((state) =>
          state.roomId === roomId
            ? {
                ...state,
                realtimeStatus: "error",
                realtimeError: error?.message || status,
              }
            : state,
        );
      }
    });
    return () => {
      active = false;
      client.removeChannel(channel);
    };
  }, [remote.status, remote.client, remote.roomId]);
  useEffect(() => {
    document.documentElement.dataset.theme = data.theme;
  }, [data.theme]);
  const setCurrent = (fn) =>
    setData((d) => ({
      ...d,
      sessions: d.sessions.map((s) => (s.id === d.activeSessionId ? fn(s) : s)),
    }));
  function persistMember(member) {
    enqueueWrite((client, roomId) =>
      client.rpc("save_score_member", {
        p_room_id: roomId,
        p_member_id: member.id,
        p_name: member.name,
        p_color: member.color,
        p_active: Boolean(member.active),
        p_sort_order:
          member.sortOrder ?? data.members.findIndex((m) => m.id === member.id),
      }),
    );
  }
  function toggleMemberParticipation(memberId) {
    const member = data.members.find((item) => item.id === memberId);
    if (!member) return;
    const next = { ...member, active: !member.active };
    const nextActiveIds = new Set(
      data.members
        .filter((item) => (item.id === memberId ? next.active : item.active))
        .map((item) => item.id),
    );
    const updatedOpenRounds = !next.active
      ? (current?.rows || [])
          .filter((row) => !row.finalized)
          .map((row) => removeInactiveFromOpenRound(row, nextActiveIds))
      : [];
    setData((d) => ({
      ...d,
      members: d.members.map((item) => (item.id === memberId ? next : item)),
      sessions: d.sessions.map((session) =>
        session.id !== d.activeSessionId
          ? session
          : {
              ...session,
              rows: session.rows.map(
                (row) =>
                  updatedOpenRounds.find((updated) => updated.id === row.id) ||
                  row,
              ),
            },
      ),
    }));
    persistMember(next);
    if (updatedOpenRounds.length) {
      enqueueWrite(async (client, roomId) => {
        for (const row of updatedOpenRounds) {
          const scores = {};
          for (const id of row.participantIds || []) {
            const wasInactive = !nextActiveIds.has(id);
            const wasAuto = id === row.autoId;
            if (
              wasInactive ||
              wasAuto ||
              (row.scores[id] === "" && !(row.entered || []).includes(id))
            ) {
              scores[id] = {
                score: Number(row.scores[id]) || 0,
                entered: (row.entered || []).includes(id),
              };
            }
          }
          const { error } = await client.rpc("save_round_scores", {
            p_room_id: roomId,
            p_round_id: row.id,
            p_scores: scores,
            p_auto_member_id: row.autoId || null,
          });
          if (error) throw error;
        }
      });
    }
  }
  const totals = useMemo(
    () =>
      Object.fromEntries(
        data.members.map((m) => [m.id, total(viewed?.rows || [], m.id)]),
      ),
    [data.members, viewed],
  );
  const chartRows = (viewed?.rows || []).filter((row) =>
    data.members.some((member) => (Number(row.scores?.[member.id]) || 0) !== 0),
  );
  const sortedHistory = [...data.sessions].reverse();

  function changeCell(rowId, memberId, rawValue) {
    const blank = rawValue === "";
    if (rawValue === "-") return;
    const val = blank ? 0 : Number(rawValue);
    if (!blank && !Number.isFinite(val)) return;
    const sourceRound = current?.rows?.find((row) => row.id === rowId);
    if (!sourceRound) return;
    // A currently active member may be entered on any existing row. If they
    // were activated later, add them to this row's participant snapshot now.
    const participants = [
      ...new Set([...participantsForRound(sourceRound), memberId]),
    ];
    const oldAutoId = sourceRound.autoId;
    const enteredBeforeRaw = sourceRound.entered || [];
    const enteredBefore = enteredBeforeRaw.filter((id) => {
      const score = sourceRound.scores?.[id];
      const hasNumber =
        score !== "" && score != null && Number.isFinite(Number(score));
      // Finalizing a blank row fills the unentered cells with zero. When reopening
      // that row, those generated zeros must not count as manual entries.
      const wasFilledZero =
        sourceRound.finalized && hasNumber && Number(score) === 0;
      return participants.includes(id) && hasNumber && !wasFilledZero;
    });
    const entered = blank
      ? enteredBefore.filter((id) => id !== memberId)
      : enteredBefore.includes(memberId)
        ? enteredBefore
        : [...enteredBefore, memberId];
    const scores = {
      ...sourceRound.scores,
      [memberId]: blank ? "" : val,
    };
    const originalParticipantIds = sourceRound.participantIds || participants;
    const inactiveSnapshotIds = originalParticipantIds.filter(
      (id) => !participants.includes(id),
    );
    inactiveSnapshotIds.forEach((id) => {
      scores[id] = 0;
    });
    const missing = participants.filter((id) => !entered.includes(id));
    const shouldAutoCalculate =
      entered.length === participants.length - 1 && missing.length === 1;
    const enteredSum = entered.reduce(
      (sum, id) => sum + (Number(scores[id]) || 0),
      0,
    );
    let autoId;
    if (shouldAutoCalculate) {
      autoId = missing[0];
      scores[autoId] = -enteredSum;
    } else {
      missing.forEach((id) => {
        scores[id] = "";
      });
    }
    const sum = participants.reduce(
      (value, id) => value + (Number(scores[id]) || 0),
      0,
    );
    const changedRound = {
      ...sourceRound,
      participantIds: [...new Set([...originalParticipantIds, ...participants])],
      entered,
      scores,
      autoId,
      finalized: false,
      isZeroSum: sum === 0,
    };
    setCurrent((session) => ({
      ...session,
      rows: session.rows.map((row) => (row.id === rowId ? changedRound : row)),
    }));
    enqueueWrite(async (client, roomId) => {
      const scores = Object.fromEntries(
        [...new Set([...originalParticipantIds, ...participants])].map((id) => {
          const isInactive = inactiveSnapshotIds.includes(id);
          return [
            id,
            {
              score: isInactive ? 0 : Number(changedRound.scores[id]) || 0,
              entered: !isInactive && changedRound.entered.includes(id),
            },
          ];
        }),
      );
      if (oldAutoId && !Object.hasOwn(scores, oldAutoId)) {
        scores[oldAutoId] = { score: 0, entered: false };
      }
      const { error } = await client.rpc("save_round_scores", {
        p_room_id: roomId,
        p_round_id: rowId,
        p_scores: scores,
        p_auto_member_id: changedRound.autoId || null,
      });
      if (error) throw error;
    });
  }
  function addRow() {
    if (roundMembers.length < 2) {
      setPage("members");
      setParticipantWarning(
        "Bật ít nhất hai thành viên trong Quản lý thành viên trước khi ghi điểm.",
      );
      return;
    }
    const rows = (current?.rows || []).map((row) => ({
      ...row,
      scores: { ...row.scores },
      entered: [...(row.entered || [])],
    }));
    const pending = rows.filter((row) => !row.finalized);
    for (const row of pending) {
      const participants = participantsForRound(row);
      const entered = [...new Set(row.entered || [])].filter((id) =>
        participants.includes(id),
      );
      const scores = { ...row.scores };
      const missing = participants.filter((id) => !entered.includes(id));
      if (entered.length === participants.length - 1 && missing.length === 1) {
        scores[missing[0]] = -entered.reduce(
          (sum, id) => sum + (Number(scores[id]) || 0),
          0,
        );
        row.autoId = missing[0];
      } else {
        const sum = entered.reduce(
          (value, id) => value + (Number(scores[id]) || 0),
          0,
        );
        if (sum !== 0) {
          setParticipantWarning(
            `Tổng điểm lượt ${row.roundNo || rows.indexOf(row) + 1} là ${fmt(sum)}. Hãy cân bằng lượt về 0 trước khi thêm lượt mới.`,
          );
          return;
        }
        missing.forEach((id) => (scores[id] = 0));
        row.autoId = undefined;
      }
      row.entered = entered;
      row.scores = scores;
      row.finalized = true;
      row.isZeroSum = true;
    }
    const newId = uid();
    const newRow = {
      id: newId,
      scores: Object.fromEntries(roundMembers.map((member) => [member.id, ""])),
      entered: [],
      participantIds: roundMembers.map((member) => member.id),
      roundNo: rows.length + 1,
      isZeroSum: true,
      finalized: false,
    };
    setCurrent((session) => ({ ...session, rows: [...rows, newRow] }));
    enqueueWrite(async (client, roomId) => {
      const { error } = await client.rpc("advance_score_round", {
        p_room_id: roomId,
        p_session_id: current.id,
        p_round_id: newId,
        p_round_no: rows.length + 1,
        p_finalize: pending.map((row) => ({
          id: row.id,
          scores: Object.fromEntries(
            Object.entries(row.scores).map(([id, score]) => [
              id,
              {
                score: Number(score) || 0,
                entered: (row.entered || []).includes(id),
              },
            ]),
          ),
          auto_member_id: row.autoId || null,
        })),
      });
      if (error) throw error;
    });
    setParticipantWarning("");
    setPage("score");
  }
  function addMember(e) {
    e.preventDefault();
    const name = nameDraft.trim();
    if (!name) return;
    const member = {
      id: uid(),
      name,
      active: true,
      sortOrder: data.members.length,
      color: ["#587c68", "#e1a64b", "#8b78bd", "#df7c69", "#4c91a0"][
        data.members.length % 5
      ],
    };
    setData((d) => ({ ...d, members: [...d.members, member] }));
    persistMember(member);
    setNameDraft("");
    setMemberModal(false);
  }
  function renameMember(id, name) {
    const next = name.trim();
    if (!next) return;
    const updated = data.members.find((member) => member.id === id);
    if (!updated) return;
    const nextMember = { ...updated, name: next };
    setData((d) => ({
      ...d,
      members: d.members.map((m) => (m.id === id ? nextMember : m)),
    }));
    persistMember(nextMember);
  }
  async function resetSession() {
    setResetError("");
    if (resetBusy) return;
    if (room && remote.status !== "connected") {
      setResetError("Chờ kết nối phòng hoàn tất rồi hãy reset để lưu phiên cũ.");
      return;
    }
    const endedSession = data.sessions.find((session) => session.id === data.activeSessionId);
    if (!endedSession) return;
    setResetBusy(true);
    setSaved(false);
    try {
      const finalizedRows = [...endedSession.rows];
      const pendingRows = [];
      for (let index = 0; index < finalizedRows.length; index += 1) {
        const row = finalizedRows[index];
        if (row.finalized) continue;
        const participants = participantsForRound(row);
        if (participants.length < 2) throw new Error("Lượt " + (row.roundNo || "mới") + " cần ít nhất hai người active.");
        const entered = [...new Set(row.entered || [])].filter((id) => participants.includes(id));
        const scores = { ...row.scores };
        (row.participantIds || []).filter((id) => !participants.includes(id)).forEach((id) => { scores[id] = 0; });
        const missing = participants.filter((id) => !entered.includes(id));
        let autoId;
        if (entered.length === participants.length - 1 && missing.length === 1) {
          autoId = missing[0];
          scores[autoId] = -entered.reduce((sum, id) => sum + (Number(scores[id]) || 0), 0);
        } else {
          const enteredSum = entered.reduce((sum, id) => sum + (Number(scores[id]) || 0), 0);
          if (enteredSum !== 0) throw new Error("Tổng điểm lượt " + (row.roundNo || "mới") + " là " + fmt(enteredSum) + ". Cân bằng lượt này về 0 trước khi reset.");
          missing.forEach((id) => { scores[id] = 0; });
        }
        const finalized = { ...row, entered, scores, autoId, finalized: true, isZeroSum: true };
        finalizedRows[index] = finalized;
        pendingRows.push(finalized);
      }

      const now = new Date();
      const day = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(now);
      const sameDayCount = data.sessions.filter((session) => session.name.startsWith("Tổng kết ngày " + day)).length;
      const archiveName = "Tổng kết ngày " + day + (sameDayCount ? " (" + (sameDayCount + 1) + ")" : "");
      const fresh = {
        id: uid(),
        name: "Phiên hiện tại",
        createdAt: now.toISOString(),
        participantIds: data.members.filter((member) => member.active).map((member) => member.id),
        rows: [],
      };

      if (room) {
        await writeQueue.current;
        for (const row of pendingRows) {
          const scores = Object.fromEntries(
            (row.participantIds || participantsForRound(row)).map((id) => [
              id,
              { score: Number(row.scores[id]) || 0, entered: (row.entered || []).includes(id) },
            ]),
          );
          const { error } = await remote.client.rpc("finalize_score_round", {
            p_room_id: remote.roomId,
            p_round_id: row.id,
            p_scores: scores,
            p_auto_member_id: row.autoId || null,
          });
          if (error) throw error;
        }
        const { error } = await remote.client.rpc("create_score_session", {
          p_room_id: remote.roomId,
          p_session_id: fresh.id,
          p_name: archiveName,
        });
        if (error) throw error;
      }

      const balances = data.members.map((member) => ({
        id: member.id,
        name: member.name,
        amount: total(finalizedRows, member.id),
      }));
      const debtors = balances.filter((player) => player.amount < 0).map((player) => ({ ...player, remaining: -player.amount }));
      const creditors = balances.filter((player) => player.amount > 0).map((player) => ({ ...player, remaining: player.amount }));
      const transfers = [];
      let debtorIndex = 0;
      let creditorIndex = 0;
      while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
        const debtor = debtors[debtorIndex];
        const creditor = creditors[creditorIndex];
        const amount = Math.min(debtor.remaining, creditor.remaining);
        if (amount > 0) transfers.push({ from: debtor.name, to: creditor.name, amount });
        debtor.remaining -= amount;
        creditor.remaining -= amount;
        if (debtor.remaining < 0.000001) debtorIndex += 1;
        if (creditor.remaining < 0.000001) creditorIndex += 1;
      }

      setData((state) => ({
        ...state,
        sessions: [
          ...state.sessions.filter((session) => session.id !== fresh.id).map((session) =>
            session.id === endedSession.id
              ? { ...session, name: archiveName, endedAt: now.toISOString(), rows: finalizedRows }
              : session,
          ),
          fresh,
        ],
        activeSessionId: fresh.id,
      }));
      setSelectedSession("");
      setCellDrafts({});
      setConfirmReset(false);
      setPage("score");
      setSettlement({ sessionName: archiveName, transfers });
      setSaved(true);
    } catch (error) {
      setResetError(error.message || "Không thể lưu phiên cũ và tạo phiên mới.");
    } finally {
      setResetBusy(false);
    }
  }
  async function copyRoomCode() {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }
  function openRoomSwitcher() {
    setMenu(false);
    setSettingsOpen(false);
    setRoomError("");
    setRoomDraft("");
    setRoomModal(true);
  }
  async function connectRoom(e) {
    e.preventDefault();
    const code = roomDraft.trim().toUpperCase();
    setRoomError("");
    if (!code) return;
    const url = import.meta.env.VITE_SUPABASE_URL,
      key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) {
      setRoomError("Cần cấu hình Supabase trong file .env trước.");
      return;
    }
    try {
      const client = createClient(url, key);
      const { data: auth } = await client.auth.getSession();
      if (!auth.session) {
        const { error } = await client.auth.signInAnonymously();
        if (error) throw error;
      }
      const { data: joined, error } = await client.rpc("join_room", {
        p_code: code,
      });
      if (error) throw error;
      const m = Array.isArray(joined) ? joined[0] : joined;
      if (!m?.room_id) throw new Error("Không tìm thấy phòng.");
      localStorage.setItem("diem-chung-room", code);
      setRoom(code);
      setRoomModal(false);
      setMenu(false);
      setRoomDraft("");
      setRemote({ status: "connecting", client, roomId: m.room_id });
    } catch (err) {
      if (isMissingRoomError(err) && (!room || code === room.toUpperCase()))
        clearMissingRoom(code);
      else setRoomError(err.message || "Không thể kết nối phòng.");
    }
  }
  async function createRoom() {
    setRoomError("");
    const url = import.meta.env.VITE_SUPABASE_URL,
      key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) {
      setRoomError("Cần cấu hình Supabase trong file .env trước.");
      return;
    }
    try {
      const client = createClient(url, key);
      const { data: auth } = await client.auth.getSession();
      if (!auth.session) {
        const { error } = await client.auth.signInAnonymously();
        if (error) throw error;
      }
      const freshSession = {
        id: uid(),
        name: "Phiên hiện tại",
        createdAt: new Date().toISOString(),
        participantIds: [],
        rows: [],
      };
      const freshRoomState = {
        members: [],
        sessions: [freshSession],
        activeSessionId: freshSession.id,
        theme: data.theme,
      };
      const { data: created, error } = await client.rpc("create_score_room", {
        p_session_id: freshSession.id,
      });
      if (error) throw error;
      const m = Array.isArray(created) ? created[0] : created;
      setData(freshRoomState);
      setSelectedSession("");
      setPage("score");
      localStorage.setItem("diem-chung-room", m.room_code);
      setRoom(m.room_code);
      setRoomModal(false);
      setMenu(false);
      setSettingsOpen(false);
      setRemote({ status: "connecting", client, roomId: m.room_id });
    } catch (err) {
      setRoomError(err.message || "Không thể tạo phòng.");
    }
  }
  // return (
  //   <main class="maintenance">
  //     <div class="icon">🔧</div>

  //     <div class="status">● ĐANG BẢO TRÌ</div>

  //     <p class="description">Chơi bài thua quá, trút giận lên phần mềm.</p>

  //     <div class="notice">
  //       Vui lòng quay trở lại sau ít hôm.
  //       <br />
  //       Đừng có mà hối!
  //     </div>
  //   </main>
  // );

  return (
    <div className="app-shell">
      {/* <header className="topbar">
        <div className="brand-mark">
          D<span>•</span>
        </div>
        <div className="brand-copy">
          <strong>điểm chung</strong>
          <span>
            {room ? <>NHÓM CỦA BẠN <b>·</b> {room}</> : "GHI ĐIỂM CHUNG · LƯU TRÊN THIẾT BỊ"}
          </span>
        </div>
        <button
          className="icon-button"
          aria-label="Tùy chọn"
          onClick={() => setMenu(true)}
        >
          <Icon name="dots" />
        </button>
      </header> */}
      <main className="main-content">
        {page === "stats" && (
          <>
            <div className="page-heading">
              <div>
                <div className="eyebrow">BẢNG ĐIỂM CHIẾN LƯỢC</div>
                <h1>Thống kê</h1>
              </div>
              <div className="sync-state">
                <i
                  className={`online-dot ${remote.status === "error" || remote.realtimeStatus === "error" ? "offline-dot" : ""}`}
                />
                <span title={remote.realtimeError || remote.error || undefined}>
                  {remote.status === "connected"
                    ? remote.realtimeStatus === "error"
                      ? "Lỗi realtime"
                      : remote.realtimeStatus !== "connected"
                        ? "Đang kết nối realtime"
                        : remote.error
                          ? "Chưa lưu được"
                          : saved
                            ? "Đã đồng bộ"
                            : "Đang lưu"
                    : remote.status === "connecting" ||
                        remote.status === "loading"
                      ? "Đang kết nối"
                      : remote.status === "error"
                        ? "Lỗi đồng bộ"
                        : "Đã kết nối"}
                </span>
              </div>
            </div>
            <div className="session-select-wrap">
              <label htmlFor="session-select">Phiên đang xem</label>
              <div className="select-shell">
                <select
                  id="session-select"
                  value={viewed?.id || ""}
                  onChange={(e) =>
                    setSelectedSession(
                      e.target.value === current.id ? "" : e.target.value,
                    )
                  }
                >
                  {sortedHistory.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id === current.id ? "Phiên hiện tại" : s.name}
                    </option>
                  ))}
                </select>
                <Icon name="chevron" size={16} />
              </div>
            </div>
            <section
              className="totals-grid"
              aria-label="Tổng điểm từng thành viên"
            >
              {data.members.map((m) => {
                const lastDelta =
                  Number(viewed?.rows?.at(-1)?.scores[m.id]) || 0;
                return (
                  <div
                    className="total-card"
                    key={m.id}
                    style={{ "--player": m.color }}
                  >
                    <span className="card-top">
                      <span className="avatar">
                        {m.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="trend">
                        {lastDelta > 0 ? "↗" : lastDelta < 0 ? "↘" : "·"}
                      </span>
                    </span>
                    <span className="player-name">{m.name}</span>
                    <strong
                      className={`total-value ${(totals[m.id] || 0) < 0 ? "negative" : ""}`}
                    >
                      {fmt(totals[m.id] || 0)}
                    </strong>
                    <span className="total-label">TỔNG ĐIỂM</span>
                  </div>
                );
              })}
            </section>
            {!data.members.length && (
              <div className="onboarding-card">
                <span className="onboarding-icon">
                  <Icon name="users" size={22} />
                </span>
                <strong>Bắt đầu với danh sách người chơi</strong>
                <p>Thêm thành viên trước, sau đó nhập điểm theo từng lượt.</p>
                <button
                  className="primary-button"
                  onClick={() => setPage("members")}
                >
                  <Icon name="plus" size={17} /> Thêm thành viên
                </button>
              </div>
            )}
            <section className="chart-panel">
              <div className="panel-head">
                <div>
                  <div className="eyebrow">DIỄN BIẾN ĐIỂM</div>
                  <h2>Tất cả thành viên</h2>
                </div>
                <span className="score-pill">
                  {data.members.length} <small>người</small>
                </span>
              </div>
              <Sparkline rows={chartRows} members={data.members} />
              <div className="chart-caption">
                <span>Điểm</span>
                <span>Lượt ghi</span>
              </div>
            </section>
            <section className="recent-panel">
              <div className="section-title">
                <h2>Phiên đã lưu</h2>
                <span>
                  {data.sessions.filter((s) => s.id !== current.id).length}{" "}
                  phiên
                </span>
              </div>
              {data.sessions.filter((s) => s.id !== current.id).length ? (
                <div className="history-list">
                  {sortedHistory
                    .filter((s) => s.id !== current.id)
                    .slice(0, 3)
                    .map((s) => (
                      <button
                        className="history-item"
                        key={s.id}
                        onClick={() => setSelectedSession(s.id)}
                      >
                        <span className="history-icon">
                          <Icon name="chart" size={17} />
                        </span>
                        <span className="history-copy">
                          <strong>{s.name}</strong>
                          <small>
                            {s.rows.length} lượt ghi · {shortDate(s.createdAt)}
                          </small>
                        </span>
                        <span className="history-arrow">→</span>
                      </button>
                    ))}
                </div>
              ) : (
                <div className="empty-history">
                  Phiên đã chốt sẽ xuất hiện ở đây sau khi reset.
                </div>
              )}
            </section>
          </>
        )}
        {page === "score" && (
          <>
            <div className="page-heading">
              <div>
                <div className="eyebrow">PHIÊN HIỆN TẠI</div>
                <h1>Ghi điểm</h1>
              </div>
              <button
                className="add-round"
                onClick={addRow}
                disabled={roundMembers.length < 2}
              >
                <Icon name="plus" size={18} />{" "}
                {roundMembers.length < 2 ? "Chọn người chơi" : "Thêm lượt"}
              </button>
            </div>

            <div className="table-meta">
              <span>{current?.rows.length || 0} ván</span>
              <span
                className={`score-save-state ${remote.error || remote.realtimeStatus === "error" ? "error" : ""}`}
                title={remote.realtimeError || remote.error || undefined}
              >
                {remote.status === "connected"
                  ? remote.realtimeStatus === "error"
                    ? "Lỗi realtime"
                    : remote.realtimeStatus !== "connected"
                      ? "Đang kết nối realtime…"
                      : remote.error
                        ? "Chưa đồng bộ"
                        : saved
                          ? "Đã đồng bộ"
                          : "Đang lưu…"
                  : remote.status === "loading" ||
                      remote.status === "connecting"
                    ? "Đang kết nối…"
                    : remote.status === "error"
                      ? "Lỗi kết nối"
                      : "Lưu trên thiết bị"}
              </span>
            </div>
            <div className="score-table-wrap">
              <table className="score-table">
                <thead>
                  <tr>
                    <th>Tổng</th>
                    {visibleScoreMembers.map((m) => (
                      <td
                        key={m.id}
                        className={
                          total(current?.rows || [], m.id) < 0 ? "negative" : ""
                        }
                      >
                        {fmt(total(current?.rows || [], m.id))}
                      </td>
                    ))}
                  </tr>
                </thead>
                <thead>
                  <tr>
                    <th className="round-head">Lượt</th>
                    {visibleScoreMembers.map((m) => (
                      <th key={m.id}>
                        <div className="player-column-heading">
                          <span
                            className="mini-avatar"
                            style={{ "--player": m.color }}
                          >
                            {m.name.slice(0, 1)}
                          </span>
                          <span>{m.name}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {(current?.rows || []).map((row, idx) => {
                    return (
                      <tr key={row.id}>
                        <th className="round-num">
                          <span>
                            {String(row.roundNo || idx + 1).padStart(2, "0")}
                          </span>
                          {row.isZeroSum === false && (
                            <span
                              className="round-warning"
                              title="Lượt này chưa cân bằng về 0"
                              aria-label="Lượt chưa cân bằng"
                            >
                              <Icon name="warning" size={15} />
                            </span>
                          )}
                        </th>
                        {visibleScoreMembers.map((m) => {
                          const draftKey = `${row.id}-${m.id}`;
                          const participates = (
                            row.participantIds || []
                          ).includes(m.id);
                          return (
                            <td
                              key={m.id}
                              className={`${m.id === row.autoId ? "auto-cell" : ""} ${!participates ? "nonparticipant-cell" : ""}`}
                              title={
                                !participates
                                  ? "Mặc định 0; có thể nhập điểm nếu thành viên tham gia lượt này"
                                  : undefined
                              }
                            >
                              <div className="cell-content">
                                <input
                                  aria-label={`Lượt ${idx + 1}, ${m.name}`}
                                  value={
                                    cellDrafts[draftKey] ??
                                      (!participates
                                        ? 0
                                        : row.scores[m.id] ??
                                          (row.finalized ? 0 : ""))
                                  }
                                  onFocus={(e) => {
                                    if (!participates && e.currentTarget.value === "0") {
                                      e.currentTarget.select();
                                    }
                                  }}
                                  onChange={(e) => {
                                    setCellDrafts((d) => ({
                                      ...d,
                                      [draftKey]: e.target.value,
                                    }));
                                    changeCell(row.id, m.id, e.target.value);
                                  }}
                                  onBlur={() =>
                                    setCellDrafts((d) => {
                                      const n = { ...d };
                                      delete n[draftKey];
                                      return n;
                                    })
                                  }
                                  // inputMode="decimal"
                                  inputMode="numeric"
                                />
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!current?.rows?.length && (
              <div className="table-empty">
                {roundMembers.length < 2 ? (
                  <>
                    <strong>Bật ít nhất hai người chơi</strong>
                    <small>Chọn người tham gia trong Quản lý thành viên.</small>
                    <button
                      className="primary-button"
                      onClick={() => setPage("members")}
                    >
                      <Icon name="users" size={17} /> Quản lý thành viên
                    </button>
                  </>
                ) : (
                  <>
                    <strong>Sẵn sàng ghi điểm</strong>
                    <small>Thêm lượt đầu tiên để bắt đầu.</small>
                    <button className="primary-button" onClick={addRow}>
                      <Icon name="plus" size={17} /> Thêm lượt ghi
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {page === "members" && (
          <>
            <div className="page-heading">
              <div>
                <div className="eyebrow">DANH SÁCH NHÓM</div>
                <h1>Thành viên</h1>
              </div>
              <button
                className="add-round"
                onClick={() => setMemberModal(true)}
              >
                <Icon name="plus" size={18} /> Thêm
              </button>
            </div>
            <p className="members-intro">
              Bật thành viên để họ xuất hiện ngay trong bảng Ghi điểm; tắt thành
              viên để ẩn họ khỏi bảng.
            </p>
            <section className="member-list">
              {data.members.map((m, i) => (
                <div className="member-row" key={m.id}>
                  <span
                    className="member-avatar"
                    style={{ "--player": m.color }}
                  >
                    {m.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="member-info">
                    <input
                      aria-label="Tên thành viên"
                      defaultValue={m.name}
                      key={`${m.id}-${m.name}`}
                      onBlur={(e) => renameMember(m.id, e.target.value)}
                      onKeyDown={(e) =>
                        e.key === "Enter" && e.currentTarget.blur()
                      }
                    />
                    <small>
                      {m.active ? "Đang tham gia" : "Không tham gia"}
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(m.active)}
                    aria-label={`${m.active ? "Tắt" : "Bật"} ${m.name} tham gia`}
                    className={`member-switch ${m.active ? "on" : ""}`}
                    onClick={() => toggleMemberParticipation(m.id)}
                  >
                    <span />
                  </button>
                  <button
                    className="subtle-button"
                    onClick={(e) => {
                      const input =
                        e.currentTarget.parentElement.querySelector("input");
                      input.focus();
                      input.select();
                    }}
                  >
                    Sửa
                  </button>
                </div>
              ))}
            </section>
            {/* <button className="wide-add" onClick={() => setMemberModal(true)}>
              <Icon name="plus" size={18} /> Thêm thành viên
            </button> */}
          </>
        )}
      </main>
      <nav className="bottom-nav">
        <button
          className={page === "stats" ? "active" : ""}
          onClick={() => {
            setPage("stats");
            setSelectedSession("");
          }}
        >
          <Icon name="chart" />
          <span>Thống kê</span>
        </button>
        <button
          className={page === "score" ? "active" : ""}
          onClick={() => setPage("score")}
        >
          <Icon name="score" />
          <span>Ghi điểm</span>
        </button>
        <button
          className={page === "members" ? "active" : ""}
          onClick={() => setPage("members")}
        >
          <Icon name="users" />
          <span>Thành viên</span>
        </button>
        <button
          className={settingsOpen ? "active" : ""}
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <Icon name="settings" />
          <span>Cài đặt</span>
        </button>
      </nav>
      <button
        className="menu-fab"
        aria-label="Mở menu"
        onClick={() => setMenu((v) => !v)}
      >
        <span className={`fab-plus ${menu ? "rotated" : ""}`}>
          <Icon name={menu ? "close" : "plus"} size={24} />
        </span>
        <span>Menu</span>
      </button>
      {menu && (
        <>
          <button
            className="scrim"
            aria-label="Đóng menu"
            onClick={() => setMenu(false)}
          />
          <div className="menu-popover">
            <div className="menu-title">Chuyển nhanh</div>
            <button
              onClick={() => {
                setPage("score");
                setMenu(false);
              }}
            >
              <span className="menu-icon">
                <Icon name="score" />
              </span>
              <span>
                <strong>Ghi điểm</strong>
                <small>Thêm hoặc sửa lượt</small>
              </span>
            </button>
            <button
              onClick={() => {
                setPage("stats");
                setSelectedSession("");
                setMenu(false);
              }}
            >
              <span className="menu-icon">
                <Icon name="chart" />
              </span>
              <span>
                <strong>Thống kê</strong>
                <small>Xem điểm và lịch sử</small>
              </span>
            </button>
            <button
              onClick={() => {
                setPage("members");
                setMenu(false);
              }}
            >
              <span className="menu-icon">
                <Icon name="users" />
              </span>
              <span>
                <strong>Quản lý thành viên</strong>
                <small>Thêm hoặc sửa tên</small>
              </span>
            </button>
            <button
              onClick={() =>
                setData((d) => ({
                  ...d,
                  theme: d.theme === "light" ? "dark" : "light",
                }))
              }
            >
              <span className="menu-icon">
                <Icon name={data.theme === "light" ? "moon" : "sun"} />
              </span>
              <span>
                <strong>
                  Giao diện {data.theme === "light" ? "tối" : "sáng"}
                </strong>
                <small>Đổi chế độ hiển thị</small>
              </span>
            </button>
            <button
              className="menu-reset"
              onClick={() => {
                setMenu(false);
                setConfirmReset(true);
              }}
            >
              <span className="menu-icon">
                <Icon name="reset" />
              </span>
              <span>
                <strong>Reset phiên</strong>
                <small>Lưu lịch sử và bắt đầu mới</small>
              </span>
            </button>
            <div className="room-share">
              <div>
                <small>{room ? "MÃ PHÒNG" : "CHIA SẺ NHÓM"}</small>
                {room ? (
                  <button
                    className="room-code-copy"
                    aria-label="Sao chép mã phòng"
                    title="Bấm để sao chép mã phòng"
                    onClick={copyRoomCode}
                  >
                    {copied ? "Đã chép!" : room}
                  </button>
                ) : (
                  <strong>Chưa kết nối</strong>
                )}
              </div>
              <div className="room-share-actions flex">
                {room ? (
                  <button
                    className="change-room-button"
                    onClick={openRoomSwitcher}
                  >
                    Đổi phòng
                  </button>
                ) : (
                  <button onClick={openRoomSwitcher}>Kết nối</button>
                )}
              </div>
            </div>
            {remote.status === "error" && (
              <div className="room-error">{remote.error}</div>
            )}
          </div>
        </>
      )}
      {settingsOpen && (
        <div
          className="settings-backdrop"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setSettingsOpen(false)
          }
        >
          <section
            className="settings-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="settings-sheet-heading">
              <strong id="settings-title">Cài đặt</strong>
              <button
                className="settings-close"
                aria-label="Đóng cài đặt"
                onClick={() => setSettingsOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="room-share settings-room-share">
              <div>
                <small>{room ? "MÃ PHÒNG" : "ĐỒNG BỘ NHÓM"}</small>
                {room ? (
                  <button
                    className="room-code-copy"
                    aria-label="Sao chép mã phòng"
                    title="Bấm để sao chép mã phòng"
                    onClick={copyRoomCode}
                  >
                    {copied ? "Đã chép!" : room}
                  </button>
                ) : (
                  <strong>Chưa kết nối</strong>
                )}
              </div>
              <div className="room-share-actions">
                {room ? (
                  <button
                    className="change-room-button"
                    onClick={openRoomSwitcher}
                  >
                    Đổi phòng
                  </button>
                ) : (
                  <button onClick={openRoomSwitcher}>Kết nối</button>
                )}
              </div>
            </div>
            <button
              className="settings-action"
              onClick={() =>
                setData((d) => ({
                  ...d,
                  theme: d.theme === "light" ? "dark" : "light",
                }))
              }
            >
              <span className="menu-icon">
                <Icon name={data.theme === "light" ? "moon" : "sun"} />
              </span>
              <span>
                <strong>
                  Giao diện {data.theme === "light" ? "tối" : "sáng"}
                </strong>
                <small>Đổi chế độ hiển thị</small>
              </span>
            </button>
            <button
              className="settings-action menu-reset"
              onClick={() => {
                setSettingsOpen(false);
                setConfirmReset(true);
              }}
            >
              <span className="menu-icon">
                <Icon name="reset" />
              </span>
              <span>
                <strong>Reset phiên</strong>
                <small>Lưu tổng kết và bắt đầu phiên mới</small>
              </span>
            </button>
            {remote.status === "error" && (
              <div className="room-error">{remote.error}</div>
            )}
          </section>
        </div>
      )}
      {memberModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) =>
            e.target === e.currentTarget && setMemberModal(false)
          }
        >
          <form className="modal-card" onSubmit={addMember}>
            <button
              type="button"
              className="modal-close"
              onClick={() => setMemberModal(false)}
            >
              <Icon name="close" />
            </button>
            <div className="eyebrow">DANH SÁCH NHÓM</div>
            <h2>Thêm thành viên</h2>
            <p>Thành viên mới sẽ xuất hiện trong các lượt ghi điểm.</p>
            <label htmlFor="new-name">Tên thành viên</label>
            <input
              autoFocus
              id="new-name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Ví dụ: An"
              maxLength={24}
            />
            <button
              className="primary-button"
              type="submit"
              disabled={!nameDraft.trim()}
            >
              <Icon name="plus" size={17} /> Thêm thành viên
            </button>
          </form>
        </div>
      )}
      {confirmReset && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) =>
            e.target === e.currentTarget && setConfirmReset(false)
          }
        >
          <div className="modal-card">
            <button
              className="modal-close"
              onClick={() => setConfirmReset(false)}
            >
              <Icon name="close" />
            </button>
            <div className="confirm-icon">
              <Icon name="reset" size={22} />
            </div>
            <div className="eyebrow">CHỐT PHIÊN</div>
            <h2>Reset và lưu dữ liệu.</h2>
            <p>Sẽ có những con cá phải trả gió!</p>
            {resetError && <div className="room-error" role="alert">{resetError}</div>}
            <div className="modal-actions">
              <button
                className="secondary-button"
                onClick={() => setConfirmReset(false)}
              >
                Tiếp tục ghi
              </button>
              <button className="primary-button" onClick={resetSession} disabled={resetBusy}>
                {resetBusy ? "Đang lưu…" : "Reset"}
              </button>
            </div>
          </div>
        </div>
      )}
      {settlement && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setSettlement(null)
          }
        >
          <section
            className="modal-card settlement-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settlement-title"
          >
            <button
              className="modal-close"
              aria-label="Đóng"
              onClick={() => setSettlement(null)}
            >
              <Icon name="close" />
            </button>
            <div className="eyebrow">{settlement.sessionName}</div>
            <h2 id="settlement-title">Tổng kết ăn chia</h2>
            <p>
              Thời tới thời tới😎:{" "}
              {[
                ...new Set(settlement.transfers.map((transfer) => transfer.to)),
              ].map((to, index, arr) => (
                <span key={to}>
                  <b>{to}</b>
                  {index < arr.length - 1 && ", "}
                </span>
              ))}
            </p>
            <p>
              Lần sau mình gỡ lại😒:{" "}
              {[
                ...new Set(
                  settlement.transfers.map((transfer) => transfer.from),
                ),
              ].map((from, index, arr) => (
                <span key={from}>
                  <b>{from}</b>
                  {index < arr.length - 1 && ", "}
                </span>
              ))}
            </p>
            {settlement.transfers.length ? (
              <ol className="settlement-list">
                {settlement.transfers.map((transfer, index) => (
                  <li key={`${index}-${transfer.from}-${transfer.to}`}>
                    <span>
                      <b>{transfer.from}</b>
                      <i> chuyển →</i>
                      <b>{transfer.to}</b>
                    </span>
                    <strong>{transfer.amount} tỷ</strong>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="settlement-empty">
                Phiên này không có điểm cần chuyển.
              </div>
            )}
            <button
              className="primary-button settlement-done"
              onClick={() => setSettlement(null)}
            >
              Đóng
            </button>
          </section>
        </div>
      )}
      {roomModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) =>
            e.target === e.currentTarget && setRoomModal(false)
          }
        >
          <form className="modal-card room-modal" onSubmit={connectRoom}>
            <button
              type="button"
              className="modal-close"
              onClick={() => setRoomModal(false)}
            >
              <Icon name="close" />
            </button>
            <div className="confirm-icon">
              <Icon name="users" size={22} />
            </div>
            <div className="eyebrow">ĐỒNG BỘ NHÓM</div>
            <h2>Kết nối phòng chơi</h2>
            <p>
              Tạo phòng mới hoặc nhập mã phòng để cùng xem và ghi điểm trên
              nhiều điện thoại. Tên thành viên và điểm sẽ được đồng bộ.
            </p>
            <label htmlFor="room-code">Mã phòng</label>
            <input
              id="room-code"
              autoFocus
              value={roomDraft}
              onChange={(e) => setRoomDraft(e.target.value.toUpperCase())}
              placeholder="Nhập mã phòng"
              maxLength={16}
            />
            {roomError && <div className="room-error">{roomError}</div>}
            <button
              className="primary-button"
              type="submit"
              disabled={!roomDraft.trim()}
            >
              Tham gia phòng
            </button>
            <button
              type="button"
              className="secondary-button create-room"
              onClick={createRoom}
            >
              Hoặc tạo phòng mới
            </button>
            <small className="room-privacy">
              Không cần tạo tài khoản. Ứng dụng dùng phiên ẩn danh để giới hạn
              quyền truy cập phòng.
            </small>
          </form>
        </div>
      )}
      {participantWarning && (
        <div
          className="notice-backdrop"
          onClick={() => setParticipantWarning("")}
        >
          <section
            className="notice-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="notice-title"
            aria-describedby="notice-message"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="notice-icon" aria-hidden="true">
              !
            </span>
            <h2 id="notice-title">Tổng chưa bằng 0</h2>
            <p id="notice-message">Có biết cộng không mà tính toán thế hả!</p>
            <button
              className="notice-button"
              autoFocus
              onClick={() => setParticipantWarning("")}
            >
              Đã hiểu
            </button>
          </section>
        </div>
      )}
      <footer className="app-footer">
        <span>
          <i
            className={`online-dot ${remote.status === "error" ? "offline-dot" : ""}`}
          />{" "}
          {remote.status === "connected"
            ? "Đồng bộ với nhóm"
            : remote.status === "error"
              ? "Chưa đồng bộ"
              : "Dữ liệu lưu trên thiết bị này"}
        </span>
      </footer>
    </div>
  );
}
export default App;
