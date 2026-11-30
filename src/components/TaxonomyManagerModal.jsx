import React, { useState } from 'react';
import { X, Save, RotateCcw, Sliders, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  taxonomyService,
  V2_COMPANIES,
  DEFAULT_DIMENSION_WEIGHTS
} from '../services/v2/taxonomyService';

const DIMENSION_LABELS = [
  { key: 'aderencia_tecnica', label: 'Aderência técnica' },
  { key: 'capacidade_habilitacao', label: 'Capacidade / habilitação' },
  { key: 'logistica', label: 'Logística (UF / mobilização)' },
  { key: 'economia', label: 'Economia (valor / margem)' },
  { key: 'prazo', label: 'Prazo disponível' }
];

export default function TaxonomyManagerModal({ isOpen, onClose, currentUser = null }) {
  const [services, setServices] = useState(() => taxonomyService.listServices());
  const [selectedId, setSelectedId] = useState(() => taxonomyService.listServices()[0]?.id || '');
  const [activeTab, setActiveTab] = useState('services'); // 'services' | 'weights'
  const [weightsCompany, setWeightsCompany] = useState(V2_COMPANIES.EXCELENCIA.id);
  const [weightsDraft, setWeightsDraft] = useState(() =>
    taxonomyService.getCompanyWeights(V2_COMPANIES.EXCELENCIA.id)
  );
  const [feedback, setFeedback] = useState(null);

  if (!isOpen) return null;

  const selectedService = services.find((s) => s.id === selectedId) || services[0] || null;

  const showNotice = (type, message) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleSaveService = async (e) => {
    e.preventDefault();
    if (!selectedService) return;
    const formData = new FormData(e.currentTarget);
    const parseCsv = (val) =>
      String(val || '')
        .split(/[\n,]+/)
        .map((x) => x.trim())
        .filter(Boolean);

    const companyIds = [];
    if (formData.get('comp_excelencia') === 'on') companyIds.push(V2_COMPANIES.EXCELENCIA.id);
    if (formData.get('comp_veeluen') === 'on') companyIds.push(V2_COMPANIES.VEELUEN.id);

    await taxonomyService.updateService(
      selectedService.id,
      {
        name: formData.get('name'),
        enabled: formData.get('enabled') === 'on',
        companyIds,
        terms: parseCsv(formData.get('terms')),
        synonyms: parseCsv(formData.get('synonyms')),
        catmatCatserCodes: parseCsv(formData.get('catCodes')),
        contextualNegatives: parseCsv(formData.get('negatives')),
        notes: formData.get('notes')
      },
      currentUser?.name || 'Operador'
    );

    setServices(taxonomyService.listServices());
    showNotice('success', `Serviço "${selectedService.name}" atualizado na taxonomia.`);
  };

  const handleSelectWeightsCompany = (cid) => {
    setWeightsCompany(cid);
    setWeightsDraft(taxonomyService.getCompanyWeights(cid));
  };

  const handleSaveWeights = (e) => {
    e.preventDefault();
    const saved = taxonomyService.setCompanyWeights(
      weightsCompany,
      weightsDraft,
      currentUser?.name || 'Operador'
    );
    setWeightsDraft(saved);
    showNotice('success', 'Pesos das 5 dimensões atualizados e normalizados para soma 100.');
  };

  const handleResetDefaults = () => {
    const next = taxonomyService.resetDefaults();
    setServices(next);
    setWeightsDraft({ ...DEFAULT_DIMENSION_WEIGHTS });
    showNotice('info', 'Taxonomia e pesos restaurados para o padrão da Especificação V2.');
  };

  const weightsSum = Object.values(weightsDraft).reduce((acc, v) => acc + (Number(v) || 0), 0);

  return (
    <div className="v-modal-backdrop" onClick={onClose}>
      <div
        className="v-modal-card"
        style={{ maxWidth: '860px', width: '94vw', maxHeight: '88vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sliders size={18} color="var(--brand-accent)" />
            <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Taxonomia Editável & Pesos de Qualificação (V2)</h2>
          </div>
          <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {feedback && (
          <div className={`v-banner v-banner-${feedback.type}`} style={{ marginBottom: '12px' }}>
            {feedback.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
            <span>{feedback.message}</span>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
          <div className="v-segmented">
            <button
              type="button"
              className={`v-segmented-btn ${activeTab === 'services' ? 'active' : ''}`}
              onClick={() => setActiveTab('services')}
            >
              Serviços ({services.length})
            </button>
            <button
              type="button"
              className={`v-segmented-btn ${activeTab === 'weights' ? 'active' : ''}`}
              onClick={() => setActiveTab('weights')}
            >
              Pesos por Empresa (5 Dimensões)
            </button>
          </div>

          <button type="button" className="v-btn v-btn-ghost v-btn-sm" onClick={handleResetDefaults}>
            <RotateCcw size={13} />
            <span>Restaurar padrão V2</span>
          </button>
        </div>

        {activeTab === 'services' && selectedService && (
          <div style={{ display: 'grid', gridTemplateColumns: '230px 1fr', gap: '16px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '56vh', overflowY: 'auto' }}>
              {services.map((srv) => (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => setSelectedId(srv.id)}
                  className={`v-btn v-btn-sm ${srv.id === selectedService.id ? 'v-btn-primary' : 'v-btn-secondary'}`}
                  style={{ justifyContent: 'space-between', textAlign: 'left', opacity: srv.enabled ? 1 : 0.55 }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{srv.name}</span>
                  <span style={{ fontSize: '0.67rem', opacity: 0.85 }}>{srv.companyIds.length === 2 ? 'Ambas' : srv.companyIds[0]?.includes('excel') ? 'Exc' : 'Vee'}</span>
                </button>
              ))}
            </div>

            <form key={selectedService.id} onSubmit={handleSaveService} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', alignItems: 'end' }}>
                <div>
                  <label className="v-label">Nome da categoria de serviço</label>
                  <input name="name" type="text" className="v-input" defaultValue={selectedService.name} required />
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', paddingBottom: '8px' }}>
                  <input name="enabled" type="checkbox" defaultChecked={selectedService.enabled !== false} />
                  <span>Ativo</span>
                </label>
              </div>

              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '0.82rem' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    name="comp_excelencia"
                    type="checkbox"
                    defaultChecked={selectedService.companyIds.includes(V2_COMPANIES.EXCELENCIA.id)}
                  />
                  <span>Excelência Ambiental</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    name="comp_veeluen"
                    type="checkbox"
                    defaultChecked={selectedService.companyIds.includes(V2_COMPANIES.VEELUEN.id)}
                  />
                  <span>Veeluen Solutions</span>
                </label>
              </div>

              <div>
                <label className="v-label">Termos principais (separados por vírgula ou quebra de linha)</label>
                <textarea name="terms" rows={2} className="v-input" defaultValue={selectedService.terms.join(', ')} />
              </div>

              <div>
                <label className="v-label">Sinônimos e siglas técnicas</label>
                <textarea name="synonyms" rows={2} className="v-input" defaultValue={selectedService.synonyms.join(', ')} />
              </div>

              <div>
                <label className="v-label">Negativos contextuais (evitam falsos positivos sem excluir ambíguos)</label>
                <textarea name="negatives" rows={2} className="v-input" defaultValue={selectedService.contextualNegatives.join(', ')} />
              </div>

              <div>
                <label className="v-label">Códigos CATMAT / CATSER confirmados (opcional)</label>
                <input
                  name="catCodes"
                  type="text"
                  className="v-input"
                  placeholder="Ex: 15113, 21458"
                  defaultValue={selectedService.catmatCatserCodes.join(', ')}
                />
              </div>

              <div>
                <label className="v-label">Observações de habilitação / acervo</label>
                <input name="notes" type="text" className="v-input" defaultValue={selectedService.notes} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                  <Save size={13} />
                  <span>Salvar categoria</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {activeTab === 'weights' && (
          <form onSubmit={handleSaveWeights} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`v-btn v-btn-sm ${weightsCompany === V2_COMPANIES.EXCELENCIA.id ? 'v-btn-primary' : 'v-btn-secondary'}`}
                onClick={() => handleSelectWeightsCompany(V2_COMPANIES.EXCELENCIA.id)}
              >
                Excelência Ambiental
              </button>
              <button
                type="button"
                className={`v-btn v-btn-sm ${weightsCompany === V2_COMPANIES.VEELUEN.id ? 'v-btn-primary' : 'v-btn-secondary'}`}
                onClick={() => handleSelectWeightsCompany(V2_COMPANIES.VEELUEN.id)}
              >
                Veeluen Solutions
              </button>
              <span className="v-tag tabular">Soma atual: {weightsSum.toFixed(0)} / 100</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
              {DIMENSION_LABELS.map((dim) => (
                <div key={dim.key} className="v-panel" style={{ padding: '12px' }}>
                  <label className="v-label">{dim.label}</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    className="v-input tabular"
                    value={weightsDraft[dim.key] ?? 0}
                    onChange={(e) =>
                      setWeightsDraft((prev) => ({
                        ...prev,
                        [dim.key]: Number(e.target.value)
                      }))
                    }
                  />
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                <Save size={13} />
                <span>Salvar pesos da empresa</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
