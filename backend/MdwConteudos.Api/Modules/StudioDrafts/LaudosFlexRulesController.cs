using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Modules.Permissions;

namespace MdwConteudos.Api.Modules.StudioDrafts;

[ApiController, Authorize, Route("api/studio/laudos-flex/regras")]
[RequirePermission("studio", "visualizar")]
[RequirePermission("studio", "converter")]
public sealed class LaudosFlexRulesController : ControllerBase
{
    private sealed record Rule(string Id, int Versao, string Titulo, string[] Fontes, string[] Dependencias,
        string[] Efeitos, string Codigo, string Homologacao, string Aplicacao);

    private static readonly Rule[] Rules =
    [
        new("antecedentes", 1, "Antecedentes",
            ["Leitor legado: TP:BTN / TFUNCAO → ObjPagina.Equacao", "ATENDIMENTO NOVO: VR_IMPRIMIRANTECEDENTES"],
            ["Campos de resposta e detalhe dos antecedentes", "OBJ_CONTROLE na execução desktop"],
            ["Composição do texto de antecedentes a partir dos campos da guia"],
            "Código inspecionado", "Cenários fictícios validados com OBJ_CONTROLE simulado. Desktop pendente.", "Consulta"),
        new("retorno", 1, "Retorno",
            ["Leitor legado: BTN Click → Evento_Valores / ExecutarEquacoes", "ATENDIMENTO NOVO: VR_IMPRIMIRRETORNO"],
            ["Campos da ficha de retorno", "OBJ_CONTROLE na execução desktop"],
            ["Composição do texto da ficha de retorno"],
            "Código inspecionado", "Cenários fictícios validados com OBJ_CONTROLE simulado. Desktop pendente.", "Consulta"),
        new("tiss-internacao", 1, "Gerar Guia TISS · Internação",
            ["ATENDIMENTO NOVO: Internação → VR_GERARGUIAINTERNACAO", "Leitor legado: BTN Click → Evento_Valores / ExecutarEquacoes"],
            ["Contexto do atendimento e dependências locais da integração TISS"],
            ["Aciona a rotina da guia de Internação no desktop"],
            "Código inspecionado", "Integração real não executada", "Consulta"),
        new("assinatura", 1, "Estrutura da assinatura",
            ["Script.RetornarTextoFinal / SubstituirVariaveis", "ScriptDll: médico do agendamento", "Ecodoppler de Carótidas e Vertebrais: referência de TMODELO"],
            ["TMODELO RTF", "VR_ASSINATURA, VR_MEDICO e VR_CRMMEDICO fornecidas pelo desktop"],
            ["Insere ou completa o bloco de assinatura no texto de impressão", "ignorarAssinatura pode omitir a assinatura no desktop"],
            "Código e RTF de referência inspecionados", "Impressão no desktop pendente", "Prévia e aplicação local no TMODELO")
    ];

    [HttpGet]
    public IActionResult List() => Ok(Rules);
}
