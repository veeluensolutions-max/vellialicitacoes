#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — AVALIADOR DE BENCHMARK ROTULADO DA FASE 3 (APENAS FIXTURE)
 * Calcula Precisão, Recall e F1 reais por empresa sobre tests/fixtures/labeled_opportunities_100.json.
 * IMPORTANTE: São resultados de validação em fixture de teste (120 exemplos rotulados), NÃO métricas de produção.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateLabeledDataset } from '../src/services/v2/qualificationEngineV2.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(__dirname, '..', 'tests', 'fixtures', 'labeled_opportunities_100.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

const report = evaluateLabeledDataset(fixture.items, { positiveThreshold: 45 });

console.log(
  JSON.stringify(
    {
      dataset: fixture.datasetName,
      isTestFixtureOnly: fixture.isTestFixtureOnly,
      totalExamples: report.totalExamples,
      threshold: report.threshold,
      modelVersion: report.modelVersion,
      semanticMatchesCount: report.overall.semanticMatches,
      byCompany: {
        'excelencia-ambiental': {
          tp: report.byCompany['excelencia-ambiental'].tp,
          fp: report.byCompany['excelencia-ambiental'].fp,
          fn: report.byCompany['excelencia-ambiental'].fn,
          tn: report.byCompany['excelencia-ambiental'].tn,
          semanticMatches: report.byCompany['excelencia-ambiental'].semanticMatches,
          precisionPct: report.byCompany['excelencia-ambiental'].precision,
          recallPct: report.byCompany['excelencia-ambiental'].recall,
          f1Pct: report.byCompany['excelencia-ambiental'].f1
        },
        'veeluen-solutions': {
          tp: report.byCompany['veeluen-solutions'].tp,
          fp: report.byCompany['veeluen-solutions'].fp,
          fn: report.byCompany['veeluen-solutions'].fn,
          tn: report.byCompany['veeluen-solutions'].tn,
          semanticMatches: report.byCompany['veeluen-solutions'].semanticMatches,
          precisionPct: report.byCompany['veeluen-solutions'].precision,
          recallPct: report.byCompany['veeluen-solutions'].recall,
          f1Pct: report.byCompany['veeluen-solutions'].f1
        }
      },
      overall: {
        precisionPct: report.overall.precision,
        recallPct: report.overall.recall,
        f1Pct: report.overall.f1
      },
      falsePositives: [
        ...report.byCompany['excelencia-ambiental'].falsePositives.map((x) => ({ company: 'excelencia-ambiental', ...x })),
        ...report.byCompany['veeluen-solutions'].falsePositives.map((x) => ({ company: 'veeluen-solutions', ...x }))
      ],
      falseNegatives: [
        ...report.byCompany['excelencia-ambiental'].falseNegatives.map((x) => ({ company: 'excelencia-ambiental', ...x })),
        ...report.byCompany['veeluen-solutions'].falseNegatives.map((x) => ({ company: 'veeluen-solutions', ...x }))
      ]
    },
    null,
    2
  )
);
