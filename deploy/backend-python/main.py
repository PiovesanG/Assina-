"""
Modulo opcional de assinatura PAdES ICP-Brasil via FastAPI + pyHanko.
Utilizado quando implantado em servidor Linux com Docker Compose (--profile pyhanko)
para suporte estendido a Carimbo do Tempo (RFC 3161 TSA) e validacao de cadeia LTV.
"""

from io import BytesIO
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import signers
from pyhanko.sign.fields import SigFieldSpec, append_signature_field
from pyhanko.sign.timestamps import HTTPTimeStamper

app = FastAPI(title="CertSign A1 - pyHanko PAdES Engine", version="1.0.0")


@app.get("/health")
def health():
    return {"status": "ok", "engine": "pyHanko"}


@app.post("/sign/pades")
async def sign_pdf_pades(
    pdf: UploadFile = File(...),
    pfx: UploadFile = File(...),
    password: str = Form(...),
    page_index: int = Form(0),
    x1: float = Form(320.0),
    y1: float = Form(60.0),
    x2: float = Form(540.0),
    y2: float = Form(140.0),
    invisible: bool = Form(False),
    tsa_url: str = Form(""),
):
    pdf_bytes = await pdf.read()
    pfx_bytes = await pfx.read()
    if not pdf_bytes.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Documento PDF invalido.")

    try:
        signer = signers.SimpleSigner.load_pkcs12_data(
            pfx_bytes, passphrase=password.encode("utf-8")
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Falha ao abrir certificado .PFX/.P12.") from exc

    writer = IncrementalPdfFileWriter(BytesIO(pdf_bytes))
    box = None if invisible else (x1, y1, x2, y2)
    append_signature_field(
        writer,
        SigFieldSpec(sig_field_name="CertSignA1_pyHanko", on_page=page_index, box=box),
    )

    timestamper = HTTPTimeStamper(tsa_url) if tsa_url.strip() else None
    meta = signers.PdfSignatureMetadata(
        field_name="CertSignA1_pyHanko",
        md_algorithm="sha256",
        subfilter=signers.fields.SigSeedSubFilter.PADES,
    )

    out = signers.sign_pdf(writer, meta, signer=signer, timestamper=timestamper)
    return Response(content=out.getvalue(), media_type="application/pdf")
