# Verificações de produção — Panutrir

## 2026-12-11 — Cartão "Metas K.A" no dashboard

**Reporte do usuário:** "Ainda não apareceu o card" (cartão Metas K.A no dashboard, home pós-login).
O diagnóstico anexado indicava `currentRoute "/"` (componente Index — página de login), e a
captura de tela do dashboard mostrava o cartão presente.

**O que foi verificado:**

1. **Código local (v0.0.58):** o cartão "Metas K.A" existe em `src/pages/Dashboard.tsx`
   (bloco de botões de navegação, `type="button"`, `onClick={() => navigate('/metas-ka')}`,
   descrição "Consulte as metas por rede e estado."). Confirmação por leitura do arquivo.
2. **Produção (https://login-panutrir-1704e.goskip.app):** a página de login responde com o
   app atual (título "Sistema de Controle de Metas"); a captura de tela do usuário mostra o
   dashboard de produção **com** o cartão "Metas K.A" visível — o deploy vigente já contém
   o cartão.
3. **Causa provável do reporte:** o usuário estava em `currentRoute "/"` (Index, tela de
   login) — sem sessão ativa o Dashboard redireciona para `/`. Após autenticar, a rota é
   `/dashboard`, onde o cartão renderiza. Cache de navegador com `index.html` antigo também
   pode explicar uma versão sem o cartão; um hard refresh resolve nesse caso.

**Ação nesta rodada:** novo commit para garantir que o pipeline de publicação gere um deploy
fresco da versão vigente (nada funcional foi alterado).

**Pendência de validação:** clicar no cartão em navegador real (produção) e confirmar que
`/metas-ka` carrega os dados via RPC `consultar_metas_ka` (exige carteira Empresa).
