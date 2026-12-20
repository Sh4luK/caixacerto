import logging
import smtplib
import ssl
from email.message import EmailMessage

from ..config import get_settings

log = logging.getLogger("caixacerto")


def send_reset(to: str, name: str, link: str) -> None:
    s = get_settings()
    if not s.smtp_host:
        log.warning("SMTP não configurado. Link para redefinir a senha de %s: %s", to, link)
        return
    msg = EmailMessage()
    msg["Subject"] = "Redefinir sua senha do Caixa Certo"
    msg["From"] = s.smtp_from or s.smtp_user
    msg["To"] = to
    msg.set_content(
        f"Olá, {name}!\n\nPara cadastrar uma nova senha, abra o link abaixo. Ele vale por {s.reset_minutes} minutos "
        f"e só pode ser usado uma vez.\n\n{link}\n\nSe você não pediu a troca, ignore este e-mail."
    )
    try:
        context = ssl.create_default_context()
        if s.smtp_port == 465:
            server = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=15, context=context)
        else:
            server = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15)
        with server:
            if s.smtp_port != 465:
                server.starttls(context=context)
            if s.smtp_user:
                server.login(s.smtp_user, s.smtp_password)
            server.send_message(msg)
    except (OSError, smtplib.SMTPException):
        log.exception("Falha ao enviar o e-mail de redefinição de senha")
