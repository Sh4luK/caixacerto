import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { Spinner } from "./components/ui";
import { type Area, useAuth } from "./lib/auth";
import Ajustes from "./pages/Ajustes";
import Assessora from "./pages/Assessora";
import Caixa from "./pages/Caixa";
import Clientes from "./pages/Clientes";
import Compras from "./pages/Compras";
import Dashboard from "./pages/Dashboard";
import Estoque from "./pages/Estoque";
import Login from "./pages/Login";
import Onboarding from "./pages/Onboarding";
import PDV from "./pages/PDV";
import Password from "./pages/Password";
import Pedidos from "./pages/Pedidos";
import Produtos from "./pages/Produtos";
import Relatorios from "./pages/Relatorios";
import Terminal from "./pages/Terminal";
import Transferencias from "./pages/Transferencias";
import Vendas from "./pages/Vendas";

function Guard({ area, children }: { area: Area; children: React.ReactNode }) {
  const { can } = useAuth();
  if (!can(area)) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-3xl bg-white p-6 text-center sm:mt-16">
        <h2 className="font-display text-xl font-bold tracking-tight">Acesso restrito</h2>
        <p className="mt-1 text-sm text-slate-500">Seu cargo não tem acesso a esta área. Troque o operador ou volte ao início.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  const { user, store, loading } = useAuth();
  if (loading) return <Spinner />;
  const setup = user?.role === "admin" && !!store && !store.onboarded_at;
  return (
    <Routes>
      <Route path="/terminal" element={<Terminal />} />
      <Route path="/esqueci-senha" element={<Password mode="forgot" />} />
      <Route path="/redefinir-senha" element={<Password mode="reset" />} />
      {!user ? (
        <>
          <Route path="/login" element={<Login key="login" mode="login" />} />
          <Route path="/cadastro" element={<Login key="signup" mode="signup" />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </>
      ) : setup ? (
        <Route path="*" element={<Onboarding />} />
      ) : (
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="assessora" element={<Guard area="assessora"><Assessora /></Guard>} />
          <Route path="pdv" element={<Guard area="pdv"><PDV /></Guard>} />
          <Route path="caixa" element={<Guard area="caixa"><Caixa /></Guard>} />
          <Route path="vendas" element={<Guard area="vendas"><Vendas /></Guard>} />
          <Route path="pedidos" element={<Guard area="pedidos"><Pedidos /></Guard>} />
          <Route path="clientes" element={<Guard area="clientes"><Clientes /></Guard>} />
          <Route path="produtos" element={<Guard area="produtos"><Produtos /></Guard>} />
          <Route path="estoque" element={<Guard area="estoque"><Estoque /></Guard>} />
          <Route path="compras" element={<Guard area="compras"><Compras /></Guard>} />
          <Route path="transferencias" element={<Guard area="transferencias"><Transferencias /></Guard>} />
          <Route path="relatorios" element={<Guard area="relatorios"><Relatorios /></Guard>} />
          <Route path="ajustes" element={<Guard area="ajustes"><Ajustes /></Guard>} />
          <Route path="login" element={<Navigate to="/" replace />} />
          <Route path="cadastro" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      )}
    </Routes>
  );
}
