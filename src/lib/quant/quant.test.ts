import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLogReturns,
  computeMoments,
  adfTest,
  computeCorrelogram,
  computeCorrelationMatrix,
  computeRollingBetaAlpha,
  normalCdf,
  normalInvCdf,
} from './stats';
import {
  computeSMA,
  computeEMA,
  computeBollingerBands,
  computeRSI,
  computeMACD,
  computeMicrostructure,
  decomposeTimeSeries,
} from './decomposition';
import {
  closeToCloseVol,
  parkinsonVol,
  garmanKlassVol,
  yangZhangVol,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  classifyVolatilityRegimes,
  computeDrawdowns,
} from './volatility';
import {
  fitGPD,
  computeEVTVaRES,
  computeVaRComparison,
  computeHillEstimator,
  computeMeanExcessPlot,
} from './evt';
import {
  blackScholesGreeks,
  solveImpliedVolatility,
  computeGEXAndSkew,
  computeBreedenLitzenbergerRND,
} from './options';
import type { OHLCVBar, OptionContract } from './types';

function makeSeededBars(n = 320): OHLCVBar[] {
  let s = 42;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const randN = () => {
    const u1 = Math.max(1e-7, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const bars: OHLCVBar[] = [];
  let price = 150;
  const start = Date.UTC(2025, 0, 2);
  for (let i = 0; i < n; i++) {
    const vol = i > 140 && i < 190 ? 0.032 : 0.014;
    const r = 0.0004 + vol * randN();
    const open = price * (1 + 0.002 * randN());
    const close = price * Math.exp(r);
    const high = Math.max(open, close) * (1 + Math.abs(0.006 * randN()));
    const low = Math.min(open, close) * (1 - Math.abs(0.006 * randN()));
    const volume = i === 10 ? 0 : Math.floor(1e7 * (0.6 + rand() * 1.4));
    bars.push({
      time: new Date(start + i * 86400000).toISOString().slice(0, 10),
      timestamp: start + i * 86400000,
      open,
      high,
      low,
      close,
      adjClose: close,
      splitAdjClose: close,
      totalReturnIndex: close / 150 * 100,
      volume,
      dollarVolume: volume * close,
    });
    price = close;
  }
  return bars;
}

test('normalCdf and normalInvCdf round-trip', () => {
  for (const p of [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99]) {
    const z = normalInvCdf(p);
    assert.ok(Math.abs(normalCdf(z) - p) < 1e-4, `Mismatch at p=${p}`);
  }
});

test('stats: moments, ADF stationarity, correlogram, correlation symmetry', () => {
  const bars = makeSeededBars(300);
  const closes = bars.map((b) => b.close);
  const logPrices = closes.map((c) => Math.log(c));
  const rets = computeLogReturns(closes);

  const m = computeMoments(rets);
  assert.equal(m.n, 299);
  assert.ok(m.annualizedVolatility > 0.05 && m.annualizedVolatility < 1.2);
  assert.ok(m.jbPValue >= 0 && m.jbPValue <= 1);

  const adfRet = adfTest(rets);
  assert.equal(adfRet.stationary5pct, true, 'Returns should be stationary');
  assert.ok(adfRet.tStatistic < adfRet.critical5pct);

  const adfPrice = adfTest(logPrices);
  assert.ok(Number.isFinite(adfPrice.tStatistic));

  const corr = computeCorrelogram(rets, 20);
  assert.equal(corr.lags.length, 20);
  assert.equal(corr.acf.length, 20);
  assert.equal(corr.pacf.length, 20);
  assert.ok(corr.acf.every((v) => v >= -1 && v <= 1));

  const mat = computeCorrelationMatrix(
    { A: rets, B: rets.map((r) => r * 0.5 + 0.001), C: rets.map((r) => -r) },
    ['A', 'B', 'C'],
    'pearson',
  );
  assert.ok(Math.abs(mat[0][0] - 1) < 1e-9);
  assert.ok(Math.abs(mat[0][1] - 1) < 1e-6);
  assert.ok(Math.abs(mat[0][2] + 1) < 1e-6);

  const spear = computeCorrelationMatrix(
    { A: rets, B: rets.map((r) => r * 2) },
    ['A', 'B'],
    'spearman',
  );
  assert.ok(Math.abs(spear[0][1] - 1) < 1e-6);

  const rf = computeRollingBetaAlpha(rets, rets, 63);
  const validBeta = rf.beta.filter((v): v is number => v !== null);
  assert.ok(validBeta.length > 100);
  assert.ok(Math.abs(validBeta[0] - 1) < 1e-4);
});

test('decomposition: indicators, zero-volume microstructure resilience, STL', () => {
  const bars = makeSeededBars(200);
  const closes = bars.map((b) => b.close);
  assert.equal(computeSMA(closes, 20).filter((v) => v !== null).length, 181);
  assert.equal(computeEMA(closes, 20).filter((v) => v !== null).length, 181);
  const bb = computeBollingerBands(closes, 20, 2);
  assert.ok(bb.upper[50]! > bb.mid[50]! && bb.mid[50]! > bb.lower[50]!);

  const rsi = computeRSI(closes, 14);
  assert.ok(rsi.filter((v) => v !== null).every((v) => v! >= 0 && v! <= 100));

  const macd = computeMACD(closes);
  assert.ok(macd.histogram.some((v) => v !== null));

  const micro = computeMicrostructure(bars, 21);
  assert.ok(Number.isFinite(micro.avgAmihud));
  assert.ok(micro.avgSpreadBps >= 0 && micro.avgSpreadBps <= 500);

  const dec = decomposeTimeSeries(closes, 21, 'additive');
  assert.ok(dec.trend.some((v) => v !== null));
  assert.ok(dec.trendStrength >= 0 && dec.trendStrength <= 1);
});

test('volatility: range estimators, EWMA, GARCH(1,1), HAR-RV, regimes, drawdowns', () => {
  const bars = makeSeededBars(300);
  const closes = bars.map((b) => b.close);
  const rets = computeLogReturns(closes);

  const c2c = closeToCloseVol(closes, 21).filter((v): v is number => v !== null);
  const pk = parkinsonVol(bars, 21).filter((v): v is number => v !== null);
  const gk = garmanKlassVol(bars, 21).filter((v): v is number => v !== null);
  const yz = yangZhangVol(bars, 21).filter((v): v is number => v !== null);
  assert.ok(c2c.length > 200 && c2c.every((v) => v > 0));
  assert.ok(pk.length > 200 && pk.every((v) => v > 0));
  assert.ok(gk.length > 200 && gk.every((v) => v > 0));
  assert.ok(yz.length > 200 && yz.every((v) => v > 0));

  const ewma = computeEWMA(rets, 0.94, true);
  assert.ok(ewma.lambda >= 0.75 && ewma.lambda <= 0.995);

  const garch = fitGarch11(rets);
  assert.ok(garch.alpha > 0 && garch.beta > 0 && garch.persistence < 1);
  assert.ok(garch.unconditionalVol > 0 && Number.isFinite(garch.unconditionalVol));

  const har = fitHarRV(bars);
  assert.ok(har.forecastNextDay > 0 && Number.isFinite(har.forecastNextDay));

  const reg = classifyVolatilityRegimes(yz);
  assert.ok(reg.means[0] <= reg.means[1] && reg.means[1] <= reg.means[2]);

  const dd = computeDrawdowns(bars, closes, 5);
  assert.ok(dd.maxDrawdown <= 0);
  assert.ok(dd.episodes.length >= 1);
});

test('evt: POT GPD fit, VaR/ES monotonicity, Hill estimator, mean excess', () => {
  const bars = makeSeededBars(350);
  const rets = computeLogReturns(bars.map((b) => b.close));
  const losses = rets.map((r) => -r);

  const gpd = fitGPD(losses, 0.92);
  assert.ok(gpd.beta > 0);
  assert.ok(gpd.nExceed >= 10);
  const { varValue, esValue } = computeEVTVaRES(gpd, 0.99);
  assert.ok(esValue >= varValue && varValue > 0);

  const cmp95 = computeVaRComparison(rets, 0.95, 0.90);
  const cmp99 = computeVaRComparison(rets, 0.99, 0.90);
  assert.ok(cmp99.historicalVaR >= cmp95.historicalVaR);
  assert.ok(cmp99.historicalES >= cmp99.historicalVaR);

  const hill = computeHillEstimator(losses.filter((l) => l > 0));
  assert.ok(hill.ks.length > 5 && hill.stableAlpha > 0);

  const me = computeMeanExcessPlot(losses, 20);
  assert.ok(me.thresholds.length >= 10);
});

test('options: Black-Scholes put-call parity, IV round-trip, GEX & RND', () => {
  const S = 200;
  const K = 205;
  const T = 0.25;
  const r = 0.045;
  const q = 0.01;
  const sigma = 0.28;

  const call = blackScholesGreeks('call', S, K, T, r, sigma, q);
  const put = blackScholesGreeks('put', S, K, T, r, sigma, q);
  const parityLhs = call.price - put.price;
  const parityRhs = S * Math.exp(-q * T) - K * Math.exp(-r * T);
  assert.ok(Math.abs(parityLhs - parityRhs) < 1e-6);

  const ivCall = solveImpliedVolatility('call', call.price, S, K, T, r, q);
  const ivPut = solveImpliedVolatility('put', put.price, S, K, T, r, q);
  assert.ok(ivCall !== null && Math.abs(ivCall - sigma) < 1e-3);
  assert.ok(ivPut !== null && Math.abs(ivPut - sigma) < 1e-3);

  // Synthetic smile chain
  const strikes = [160, 170, 180, 190, 195, 200, 205, 210, 220, 230, 240];
  const calls: OptionContract[] = strikes.map((k) => {
    const iv = 0.24 + 0.00004 * (k - 200) * (k - 200) - 0.001 * (k - 200);
    const p = blackScholesGreeks('call', S, k, T, r, iv, q).price;
    return {
      contractSymbol: `TST_C_${k}`,
      strike: k,
      expiration: '2027-03-19',
      lastPrice: p,
      bid: p * 0.98,
      ask: p * 1.02,
      mid: p,
      volume: 100,
      openInterest: k >= 200 ? 5000 : 1200,
      impliedVolatility: iv,
      inTheMoney: k < S,
    };
  });
  const puts: OptionContract[] = strikes.map((k) => {
    const iv = 0.25 + 0.00005 * (k - 200) * (k - 200) - 0.0012 * (k - 200);
    const p = blackScholesGreeks('put', S, k, T, r, iv, q).price;
    return {
      contractSymbol: `TST_P_${k}`,
      strike: k,
      expiration: '2027-03-19',
      lastPrice: p,
      bid: p * 0.98,
      ask: p * 1.02,
      mid: p,
      volume: 100,
      openInterest: k <= 200 ? 6000 : 1000,
      impliedVolatility: iv,
      inTheMoney: k > S,
    };
  });

  const gex = computeGEXAndSkew(calls, puts, S, T, r, q);
  assert.ok(gex.callWall !== null && gex.putWall !== null);
  assert.ok(gex.atmIV > 0.15 && gex.atmIV < 0.45);
  assert.ok(gex.skew25Delta !== null && gex.skew25Delta > 0);

  const rnd = computeBreedenLitzenbergerRND(calls, puts, S, T, r, q);
  assert.ok(rnd.strikes.length === 100);
  assert.ok(rnd.density.every((d) => d >= 0 && Number.isFinite(d)));
  assert.ok(rnd.impliedMean > 150 && rnd.impliedMean < 250);
  assert.ok(rnd.integral > 0.5 && rnd.integral < 1.2);
});
