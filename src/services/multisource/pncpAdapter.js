/**
 * VELLIA LICITAÇÕES — FASE 15: ARQUITETURA MULTIFONTE
 * pncpAdapter.js: Adaptador e Normalizador PNCP -> OpportunityDTO
 * 
 * Atende aos requisitos:
 * - Itens 5, 6: Normalização de todos os campos do PNCP para o OpportunityDTO canônico
 * - Item 7: Link oficial preservado (Abrir no PNCP)
 * - Item 19: Source Confidence Alta para a API oficial do PNCP
 */

import { createOpportunityDTO, SourceType, RecordType, SourceConfidence } from './opportunityDTO.js';

export class PNCPAdapter {
  /**
   * Converte o payload bruto do PNCP para o OpportunityDTO padrão
   */
  static toDTO(raw) {
    if (!raw) return null;

    const externalId = raw.idPncp || `${raw.orgaoEntidade?.cnpj}-${raw.anoContratacao}-${raw.numeroContratacao}`;
    const contractor = raw.orgaoEntidade?.razaoSocial || 'Órgão Público Federal/Estadual';
    const contractorCnpj = raw.orgaoEntidade?.cnpj || '';
    const contractorUnit = raw.unidadeOrgao?.nomeUnidade || '';
    const processNumber = raw.numeroProcesso || raw.numeroContratacao || '';
    const object = raw.objetoContratacao || 'Objeto não especificado no edital';
    const description = raw.informacaoComplementar || object;
    const title = `PNCP ${raw.numeroContratacao || ''} — ${contractor}`.trim();
    const modality = raw.modalidadeNome || 'Pregão Eletrônico';
    const disputeMode = raw.modoDisputaNome || 'Aberto';
    const judgmentCriteria = raw.criterioJulgamentoNome || 'Menor Preço';
    const legalFramework = raw.amparoLegal?.nome || 'Lei 14.133/2021';
    const publicationDate = raw.dataPublicacaoPncp || new Date().toISOString();
    const proposalStart = raw.dataInicioRecebimentoPropostas || publicationDate;
    const closingDate = raw.dataFimRecebimentoPropostas || null;

    const state = raw.unidadeFederativa?.sigla || 'PE';
    const city = raw.municipio?.nome || 'Recife';
    const location = `${city} - ${state}`;

    let estimatedValue = null;
    if (raw.valorTotalEstimado !== undefined && raw.valorTotalEstimado !== null) {
      estimatedValue = typeof raw.valorTotalEstimado === 'number'
        ? `R$ ${raw.valorTotalEstimado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : String(raw.valorTotalEstimado);
    }

    const officialUrl = raw.linkSistemaOrigem || `https://pncp.gov.br/app/editais/${contractorCnpj}/${raw.anoContratacao || 2026}/${raw.numeroContratacao || ''}`;

    return createOpportunityDTO({
      source: SourceType.PNCP,
      recordType: RecordType.OPPORTUNITY,
      externalId,
      processNumber,
      contractor,
      contractorCnpj,
      contractorUnit,
      title,
      object,
      description,
      modality,
      disputeMode,
      judgmentCriteria,
      legalFramework,
      publicationDate,
      proposalStart,
      closingDate,
      estimatedValue,
      state,
      city,
      location,
      officialUrl,
      srp: Boolean(raw.srp),
      items: raw.itens || [],
      rawPayload: raw,
      confidence: SourceConfidence.HIGH
    });
  }

  /**
   * Converte OpportunityDTO para a entidade padrão utilizada pelo OpportunityService e Motor de Aderência
   */
  static toEntity(dto) {
    if (!dto) return null;

    // Calcula dias restantes com suporte a datas DD/MM/YYYY e ISO YYYY-MM-DD
    let daysLeft = 0;
    if (dto.closingDate) {
      const s = String(dto.closingDate).trim();
      const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
      const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      let target = null;
      if (br) target = new Date(Number(br[3]), Number(br[2]) - 1, Number(br[1]));
      else if (iso) target = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      else target = new Date(s);

      if (target && !isNaN(target.getTime())) {
        target.setHours(0, 0, 0, 0);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        daysLeft = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    const raw = dto.rawPayload || {};
    const portalLabel = raw.portal || 'PNCP';
    const cleanId = `REAL-${String(dto.externalId || '').replace(/[^a-zA-Z0-9-_]/g, '-')}`;

    return {
      id: cleanId,
      idPncp: dto.externalId,
      number: raw.numeroContratacao || dto.processNumber || dto.externalId,
      processNumber: dto.processNumber,
      portal: portalLabel,
      client: dto.contractor,
      clientCnpj: dto.contractorCnpj,
      contractorUnit: dto.contractorUnit,
      title: dto.title,
      object: dto.object,
      description: dto.description,
      modality: dto.modality,
      disputeMode: dto.disputeMode,
      judgmentCriteria: dto.judgmentCriteria,
      legalFramework: dto.legalFramework,
      situation: raw.situacaoCompraNome || 'Recebendo Propostas',
      publishDate: dto.publicationDate,
      proposalStart: dto.proposalStart,
      endDate: dto.closingDate,
      daysLeft: Math.max(0, daysLeft),
      estimatedValue: dto.estimatedValue || 'Ver no Edital Oficial',
      location: dto.location,
      state: dto.state,
      city: dto.city,
      url: dto.officialUrl,
      pncpUrl: raw.pncpUrl || dto.officialUrl,
      officialPortalUrl: dto.officialUrl,
      esfera: raw.orgaoEntidade?.esferaId || (raw.isMunicipal ? 'M' : ''),
      isMunicipal: Boolean(raw.isMunicipal),
      isSaneamento: Boolean(raw.isSaneamento),
      srp: dto.srp,
      items: dto.items,
      primarySource: portalLabel,
      sources: [portalLabel],
      sourceConfidence: dto.confidence,
      hasDiscrepancy: false,
      discrepancyDetails: null
    };
  }
}
