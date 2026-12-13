import { useEffect, useRef } from "react";
import type { IChartApi, ISeriesApi, CandlestickData, Time } from "lightweight-charts";
import { LineStyle } from "lightweight-charts";
import {
  sma,
  ema,
  rsi,
  macd,
  bollingerBands,
  atr,
  stochastic,
  vwap,
  INDICATOR_REGISTRY,
  type BollingerMaType,
  type BollingerSource,
  type IndicatorInstance,
} from "../../lib/indicators.ts";
import { toIndicatorCandles } from "./utils.ts";
import { CHART_COLORS } from "./constants.ts";
import { BandsIndicator } from "../../lib/chart-plugins/bands-indicator/bands-indicator.ts";

const HIDDEN_PRICE_LINE = { priceLineVisible: false, lastValueVisible: false } as const;

export function useIndicators(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  chartData: CandlestickData<Time>[],
  activeIndicators: IndicatorInstance[],
  isDark: boolean,
): void {
  const indicatorSeriesRef = useRef<Map<string, ISeriesApi<"Line"> | ISeriesApi<"Histogram">>>(
    new Map(),
  );
  const colors = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  useEffect(() => {
    if (!chartRef.current || !candleSeriesRef.current || chartData.length === 0) return;

    const chart = chartRef.current;
    const indCandles = toIndicatorCandles(chartData);

    // Remove old indicator series
    for (const [_key, series] of indicatorSeriesRef.current) {
      try {
        chart.removeSeries(series);
      } catch {
        /* already removed */
      }
    }
    indicatorSeriesRef.current.clear();

    for (const indicator of activeIndicators) {
      const { type } = indicator;
      const config = INDICATOR_REGISTRY.find((r) => r.type === type);
      if (!config) continue;

      switch (type) {
        case "SMA": {
          const data = sma(indCandles, indicator.params.period ?? config.defaultParams.period!);
          const s = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: indicator.color,
            lineWidth: 1,
            priceScaleId: "right",
          });
          s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(indicator.id, s);
          break;
        }
        case "EMA": {
          const data = ema(indCandles, indicator.params.period ?? config.defaultParams.period!);
          const s = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: indicator.color,
            lineWidth: 1,
            priceScaleId: "right",
          });
          s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(indicator.id, s);
          break;
        }
        case "RSI": {
          const data = rsi(indCandles, indicator.params.period ?? config.defaultParams.period);
          const s = chart.addLineSeries({ ...HIDDEN_PRICE_LINE, color: indicator.color, lineWidth: 1, priceScaleId: "rsi" });
          s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-line`, s);
          const refHigh = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: "#555",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceScaleId: "rsi",
          });
          refHigh.setData(data.map((p) => ({ time: p.time as Time, value: 70 })));
          indicatorSeriesRef.current.set(`${indicator.id}-70`, refHigh);
          const refLow = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: "#555",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceScaleId: "rsi",
          });
          refLow.setData(data.map((p) => ({ time: p.time as Time, value: 30 })));
          indicatorSeriesRef.current.set(`${indicator.id}-30`, refLow);
          break;
        }
        case "MACD": {
          const data = macd(
            indCandles,
            indicator.params.fast ?? config.defaultParams.fast,
            indicator.params.slow ?? config.defaultParams.slow,
            indicator.params.signal ?? config.defaultParams.signal,
          );
          const mLine = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: indicator.color,
            lineWidth: 1,
            priceScaleId: "macd",
          });
          mLine.setData(data.macd.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-line`, mLine);
          const sLine = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: "#ff9800",
            lineWidth: 1,
            priceScaleId: "macd",
          });
          sLine.setData(data.signal.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-signal`, sLine);
          const histo = chart.addHistogramSeries({ ...HIDDEN_PRICE_LINE, priceScaleId: "macd" });
          histo.setData(
            data.histogram.map((p) => ({
              time: p.time as Time,
              value: p.value,
              color: p.value >= 0 ? colors.up + "99" : colors.down + "99",
            })),
          );
          indicatorSeriesRef.current.set(`${indicator.id}-hist`, histo);
          break;
        }
        case "BOLL": {
          const data = bollingerBands(
            indCandles,
            indicator.params.period ?? config.defaultParams.period,
            indicator.params.stdDev ?? config.defaultParams.stdDev,
            {
              source: (indicator.options?.source ?? config.defaultOptions?.source) as BollingerSource,
              maType: (indicator.options?.maType ?? config.defaultOptions?.maType) as BollingerMaType,
              offset: indicator.params.offset ?? config.defaultParams.offset,
            },
          );
          const bandColor = indicator.options?.bandColor ?? indicator.color;
          const basisColor = indicator.options?.basisColor ?? indicator.color;
          const fillColor = indicator.options?.fillColor ?? bandColor;
          const upper = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: `${bandColor}80`,
            lineWidth: 1,
            priceScaleId: "right",
          });
          upper.setData(data.upper.map((p) => ({ time: p.time as Time, value: p.value })));
          const bands = new BandsIndicator({
            lineColor: bandColor,
            fillColor: `${fillColor}18`,
          });
          upper.attachPrimitive(bands);
          bands.setBands(
            data.upper.map((point, index) => ({
              time: point.time as Time,
              upper: point.value,
              lower: data.lower[index]!.value,
            })),
          );
          indicatorSeriesRef.current.set(`${indicator.id}-upper`, upper);
          const mid = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: basisColor,
            lineWidth: 1,
            priceScaleId: "right",
          });
          mid.setData(data.middle.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-mid`, mid);
          const lower = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: `${bandColor}80`,
            lineWidth: 1,
            priceScaleId: "right",
          });
          lower.setData(data.lower.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-lower`, lower);
          break;
        }
        case "ATR": {
          const data = atr(indCandles, indicator.params.period ?? config.defaultParams.period);
          const s = chart.addLineSeries({ ...HIDDEN_PRICE_LINE, color: indicator.color, lineWidth: 1, priceScaleId: "atr" });
          s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(indicator.id, s);
          break;
        }
        case "STOCH": {
          const data = stochastic(
            indCandles,
            indicator.params.kPeriod ?? config.defaultParams.kPeriod,
            indicator.params.dPeriod ?? config.defaultParams.dPeriod,
          );
          const kLine = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: indicator.color,
            lineWidth: 1,
            priceScaleId: "stoch",
          });
          kLine.setData(data.k.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-k`, kLine);
          const dLine = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: "#ff7043",
            lineWidth: 1,
            priceScaleId: "stoch",
          });
          dLine.setData(data.d.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(`${indicator.id}-d`, dLine);
          break;
        }
        case "VWAP": {
          const data = vwap(indCandles);
          const s = chart.addLineSeries({
            ...HIDDEN_PRICE_LINE,
            color: indicator.color,
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            priceScaleId: "right",
          });
          s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
          indicatorSeriesRef.current.set(indicator.id, s);
          break;
        }
      }
    }
    // chartRef/candleSeriesRef are stable refs; colors derived from isDark dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndicators, chartData, isDark]);
}
