import { useEffect, useMemo, useRef, useState } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import { INDICATOR_COLORS, type ComputedIndicator, type IndicatorDef } from '../domain/indicators';
import type { ChartMarker } from '../components/chartTypes';
import { studyWorker, toScriptBars } from '../script/client';
import type { ScriptError, ScriptMeta, SeriesOutput } from '../script/types';
import { findScript, libraryOf, scripts, studyResults, type StudyRef } from '../state/scripts';
import { useStore } from '../state/store';
import { announce } from '../state/alerts';
import { quoteKey } from '../data/priceHub';
import { pairLabel } from '../domain/format';

/** Alerts a script raised, per pane and study, so each one rings once. */
const heard = new Map<string, Set<string>>();

interface Result {
  meta: ScriptMeta;
  output: SeriesOutput;
}

const EMPTY_MINUTES = new Float64Array(0);

function studyDef(ref: StudyRef, meta: ScriptMeta, output: SeriesOutput): IndicatorDef {
  const plots = output.plots.filter((plot) => output.series[plot.key]?.some(Number.isFinite));
  return {
    id: `script:${ref.scriptId}:${plots.map((plot) => `${plot.key}/${plot.style ?? 'line'}`).join(',')}`,
    name: meta.name,
    short: meta.name,
    group: 'Momentum',
    placement: meta.placement,
    blurb: meta.description ?? '',
    params: [],
    outputs: plots.map((plot, k) => ({
      key: plot.key,
      label: plot.label,
      style: plot.style ?? 'line',
      color: plot.color ?? INDICATOR_COLORS[(k + 2) % INDICATOR_COLORS.length],
      width: plot.width,
    })),
    levels: meta.levels,
    range: meta.range,
    format: meta.placement === 'price' ? 'price' : 'fixed',
    compute: () => output.series,
  };
}

function label(meta: ScriptMeta, ref: StudyRef): string {
  const values = Object.keys(meta.inputs).map((key) => ref.inputs[key] ?? meta.inputs[key].default).filter((value) => typeof value !== 'boolean');
  return values.length ? `${meta.name} ${values.join(' ')}` : meta.name;
}

/** Runs the scripts placed on charts over one pane's candles, off the main thread. */
/** Studies that ran out of time, by code and inputs. */
const stalled = new Map<string, ScriptError>();

export function useScriptStudies(paneId: string, instrument: Instrument, bars: DollarBar[]) {
  const state = useStore(scripts);
  const studies = state.studies;
  const [results, setResults] = useState<Record<string, Result | { error: ScriptError }>>({});
  const signature = useMemo(() => studies.map((ref) => `${ref.uid}|${ref.visible}|${JSON.stringify(ref.inputs)}|${findScript(ref.scriptId, state)?.source.length}:${findScript(ref.scriptId, state)?.source}`).join('\n'), [studies, state]);
  const lastRun = useRef(0);
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const tail = bars.length ? `${bars.length}:${bars.at(-1)!.close}:${bars.at(-1)!.endTime}` : '';

  useEffect(() => {
    const visible = studies.filter((ref) => ref.visible);
    if (!visible.length || !barsRef.current.length) {
      setResults({});
      return undefined;
    }
    let cancelled = false;
    // Live candles change every second; scripts rerun at most every 2 s.
    const wait = Math.max(150, 2_000 - (Date.now() - lastRun.current));
    const timer = setTimeout(async () => {
      lastRun.current = Date.now();
      const current = barsRef.current;
      const asset = { symbol: instrument.symbol, bars: toScriptBars(current), minuteTimes: EMPTY_MINUTES, minuteOpens: EMPTY_MINUTES, minuteCloses: EMPTY_MINUTES };
      const library = libraryOf();
      const next: Record<string, Result | { error: ScriptError }> = {};
      for (const ref of visible) {
        const script = findScript(ref.scriptId);
        if (!script) continue;
        // A study that ran out of time once isn't rerun on every tick until its code or inputs change,
        // so it can't keep a core busy and hold up the other studies and bots.
        const signature = `${script.source}\u0000${JSON.stringify(ref.inputs ?? {})}`;
        const stall = stalled.get(signature);
        if (stall) {
          next[ref.uid] = { error: stall };
          continue;
        }
        const response = await studyWorker.run({ source: script.source, library, inputs: ref.inputs, assets: [asset], mode: 'indicator' }, 8_000);
        if (response.error && response.elapsed >= 7_000) stalled.set(signature, { ...response.error, message: `${response.error.message} It stays off until you change the script or its inputs.` });
        if (cancelled) return;
        next[ref.uid] = response.error || !response.meta || !response.outputs?.[0]
          ? { error: response.error ?? { message: 'The script returned nothing.' } }
          : { meta: response.meta, output: response.outputs[0] };
      }
      if (cancelled) return;
      // ctx.alert() on the newest candles rings like any other alert; what was already there on load stays quiet.
      for (const [studyUid, value] of Object.entries(next)) {
        if ('error' in value) continue;
        const id = `${paneId}:${studyUid}`;
        const first = !heard.has(id);
        const seen = heard.get(id) ?? new Set<string>();
        heard.set(id, seen);
        for (const alert of value.output.alerts ?? []) {
          const tag = `${alert.startTime ?? alert.time}:${alert.message}`;
          if (seen.has(tag)) continue;
          seen.add(tag);
          if (!first && alert.index >= current.length - 3) {
            announce({ key: quoteKey(instrument), label: value.meta.name, text: `${value.meta.name} on ${pairLabel(instrument)}: ${alert.message}`, time: Date.now() });
          }
        }
      }
      setResults(next);
      studyResults.set((all) => {
        const copy = { ...all };
        for (const key of Object.keys(copy)) if (key.startsWith(`${paneId}:`)) delete copy[key];
        for (const [studyUid, value] of Object.entries(next)) {
          copy[`${paneId}:${studyUid}`] = 'error' in value ? { key: `${paneId}:${studyUid}`, error: value.error } : { key: `${paneId}:${studyUid}`, meta: value.meta, output: value.output };
        }
        return copy;
      });
    }, wait);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signature, tail, instrument.symbol, paneId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => studyResults.set((all) => {
    const copy = { ...all };
    for (const key of Object.keys(copy)) if (key.startsWith(`${paneId}:`)) delete copy[key];
    return copy;
  }), [paneId]);

  return useMemo(() => {
    const computed: ComputedIndicator[] = [];
    const markers: ChartMarker[] = [];
    for (const ref of studies) {
      const result = results[ref.uid];
      if (!ref.visible || !result || 'error' in result) continue;
      const { meta, output } = result;
      // Results from a run on fewer candles stay aligned to the start; pad the rest.
      const series: Record<string, number[]> = {};
      for (const [key, values] of Object.entries(output.series)) {
        series[key] = values.length >= bars.length ? values.slice(0, bars.length) : [...values, ...new Array<number>(bars.length - values.length).fill(NaN)];
      }
      const def = studyDef(ref, meta, { ...output, series });
      const colors: Record<string, string> = {};
      for (const outputDef of def.outputs) colors[outputDef.key] = outputDef.color;
      computed.push({ instance: { uid: ref.uid, type: def.id, params: {}, visible: true, colors }, def, label: label(meta, ref), series });
      for (const marker of output.markers.slice(-400)) {
        const bar = bars[marker.index];
        if (!bar) continue;
        markers.push({
          id: `${ref.uid}:${marker.index}:${marker.text ?? ''}`,
          time: bar.startTime,
          position: marker.position,
          shape: marker.shape,
          color: marker.color ?? '#d9a21b',
          text: marker.text,
        });
      }
    }
    return { computed, markers, owns: (studyUid: string) => studies.some((ref) => ref.uid === studyUid) };
  }, [studies, results, bars]);
}
