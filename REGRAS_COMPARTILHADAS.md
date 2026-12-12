# Regras compartilhadas — CONTEUDOS REFATORACAO C#

## Decisões e continuidade

- 11/12/2026 — O modo voz do Studio permite organizar medidas com duas pinças independentes e revisar as posições antes de aplicar o conjunto. A organização visual permanece durante a pausa da câmera no editor aberto. Fluxo e roteiro de homologação no [manual de voz](docs/STUDIO_VOZ_GUIADO.md#piloto-de-edição-com-gestos). Pendente a validação com câmera e microfone reais.

- 11/12/2026 — O editor guiado por etapas aceita “Olá, assistente” para ditar e “Aplicar alteração” como fala separada para confirmar pelo botão existente. Fluxo e permissão do microfone no [manual de voz](docs/STUDIO_VOZ_GUIADO.md#ditado-por-etapas-com-palavra-de-ativação). Pendente homologação com microfone real.

- 11/12/2026 — A prévia dos gestos projeta as linhas nas colunas e compartilha a ordem com a revisão. O ✓ verde indica encaixe proposto. Aceite com webcam e medição a 60 FPS pendentes. Ver [manual de voz](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).

- 12/12/2026 — No Studio Voz, a linha acompanha a pinça e o encaixe mantém o destino filtrado. A área de apoio substitui os cartões soltos sobre o modelo. O ✓ indica prévia, com desfazer antes da aplicação em lote. Testes focados e simulação no Chrome nos dois temas passaram. Pendentes câmera, microfone e 60 FPS em sessão real. Ver [manual de voz](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).

- 12/12/2026 — Corrigida a oscilação de posições pendentes no Studio Voz. A medição preserva a animação corrente e tolera arredondamento de margens fracionárias. 53 testes passaram e a reativação simulada com rolagem ficou estável no Chrome. Pendente validação com webcam real. [Roteiro de estabilidade](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).
