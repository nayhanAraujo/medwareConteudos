using System.Text.Json;
using ConversorHtml.Application.Interfaces;
using ConversorHtml.Domain.Models;
using MdwConteudos.Api.Modules.FormulasModelos;

namespace MdwConteudos.Api.Modules.StudioDrafts;

public static class ImportedVoiceEditor
{
    public static StudioDocument Document(VoiceSession session) => JsonSerializer.Deserialize<StudioDocument>(session.ImportedDocumentJson!, StudioDocumentEditor.Json)!;
    public static VoiceApplyResult Apply(VoiceSession session, VoiceStructurePlan plan, long revision, IReadOnlyList<VariavelOpcao> catalog)
    {
        lock (session.EditGate)
        {
            if (revision != session.ImportedRevision) throw new StudioException(409, "O modelo foi alterado enquanto a fala era processada. Tente novamente.");
            if (plan.Commands is null || plan.Commands.Count is < 1 or > 20) throw new StudioException(400, "Não foram reconhecidos comandos estruturais. O modelo foi preservado.");
            var original = session.ImportedDocumentJson!; var doc = Document(session);
            var undo = session.ImportedUndo.ToList(); var redo = session.ImportedRedo.ToList();
            var reversal = plan.Commands.Any(c => c.Name is "desfazer_alteracao" or "refazer_alteracao");
            if (reversal && plan.Commands.Count != 1) throw new StudioException(400, "Solicite desfazer/refazer separadamente.");
            if (reversal)
            {
                var source = plan.Commands[0].Name == "desfazer_alteracao" ? undo : redo;
                var target = plan.Commands[0].Name == "desfazer_alteracao" ? redo : undo;
                if (source.Count == 0) throw new StudioException(409, "Não há alteração para desfazer/refazer nesta sessão.");
                doc = JsonSerializer.Deserialize<StudioDocument>(source[^1], StudioDocumentEditor.Json)!;
                source.RemoveAt(source.Count - 1); target.Add(original);
                StudioDependencyGuard.Ensure(Document(session), doc, catalog, "restore");
                StudioJsonImport.EnsureSafeChange(Document(session), doc);
            }
            else
            {
                foreach (var call in plan.Commands)
                {
                    var (type, payload) = StudioRealtimeAdapter.Map(call.Name, call.Arguments);
                    doc = StudioDocumentEditor.Apply(doc, new(Guid.NewGuid().ToString(), revision, type, JsonSerializer.SerializeToElement(payload)), catalog);
                }
                undo.Add(original); redo.Clear();
            }
            StudioDependencyGuard.Ensure(Document(session), doc, catalog, "restore");
            var output = Commit(session, doc, undo, redo, catalog);
            return new(output, plan.Summary ?? "Estrutura atualizada.", StudioJsonImport.Problems(doc).Select(p => p.Message).ToArray(), session.ImportedRevision, StudioDraftService.Hash(session.ImportedDocumentJson!));
        }
    }

    // Call while holding the temporary session's edit lock, after validating the new document.
    internal static string Commit(VoiceSession session, StudioDocument document, List<string> undo, List<string> redo, IReadOnlyList<VariavelOpcao> catalog)
    {
        var output = StudioJsonImport.Export(document, catalog);
        var stored = JsonSerializer.Serialize(document, StudioDocumentEditor.Json);
        if (undo.Count > 50) undo.RemoveAt(0);
        session.ImportedDocumentJson = stored;
        session.CamposScriptJson = output;
        session.ImportedUndo = undo;
        session.ImportedRedo = redo;
        session.ImportedRevision++;
        return output;
    }
}
