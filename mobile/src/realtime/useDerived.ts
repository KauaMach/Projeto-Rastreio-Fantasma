import { useEffect, useMemo, useState } from "react";
import { deriveVehicles } from "../shared/view";
import { useLive } from "./liveStore";

/** Relógio em segundos que "bate" a cada `ms`, para a contagem regressiva andar entre as atualizações. */
export function useNowSeconds(ms = 5000): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Rota + veículos já com status e ETA calculados (via shared/view.js, o mesmo código do web). */
export function useDerived() {
  const route = useLive((s) => s.route);
  const routeError = useLive((s) => s.routeError);
  const vehicles = useLive((s) => s.vehicles);
  const ready = useLive((s) => s.ready);
  const conn = useLive((s) => s.conn);
  const now = useNowSeconds();
  const vs = useMemo(
    () => (route ? deriveVehicles(route, Object.values(vehicles), now) : []),
    [route, vehicles, now],
  );
  return { route, routeError, vs, ready, conn, now };
}
