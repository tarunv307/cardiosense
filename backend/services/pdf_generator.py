from __future__ import annotations

"""
Zero-Dependency Valid PDF 1.4 Report Generator for CardioSense Digital Health Reports.
Generates standards-compliant PDF bytes (%PDF-1.4) directly in Python so clinical
screening reports export cleanly across Linux/Render without native C dependencies.
"""

from typing import List


def _escape_pdf_text(text: str) -> str:
    ascii_safe = text.encode("latin-1", "replace").decode("latin-1")
    return ascii_safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_clinical_pdf(title: str, lines: List[str]) -> bytes:
    """
    Renders a structured multi-line Digital Health Report into valid PDF 1.4 bytes.
    Supports automatic page breaks across Letter-sized pages (612 x 792 pt).
    """
    lines_per_page = 48
    pages_lines: List[List[str]] = [
        lines[i : i + lines_per_page] for i in range(0, max(1, len(lines)), lines_per_page)
    ]

    objects: List[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    # 1: Catalog (placeholder updated after pages known)
    catalog_id = add_obj(b"")
    # 2: Pages (placeholder)
    pages_id = add_obj(b"")
    # 3: Regular Font, 4: Bold Font
    font_reg_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    font_bold_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    page_ids: List[int] = []
    for p_idx, p_lines in enumerate(pages_lines):
        stream_cmds: List[str] = [
            "0.08 0.26 0.63 rg",
            "40 748 532 24 re f",
            "BT",
            "/F2 11 Tf",
            "1 1 1 rg",
            f"48 756 Td ({_escape_pdf_text(title)}) Tj",
            "ET",
            "BT",
            "/F1 8.5 Tf",
            "0.25 0.32 0.45 rg",
            f"480 732 Td (Page {p_idx + 1} of {len(pages_lines)}) Tj",
            "ET",
        ]

        y = 716
        for raw_line in p_lines:
            is_heading = raw_line.startswith("## ")
            text = raw_line[3:] if is_heading else raw_line
            stream_cmds.append("BT")
            if is_heading:
                stream_cmds.append("/F2 10.5 Tf")
                stream_cmds.append("0.06 0.12 0.21 rg")
            else:
                stream_cmds.append("/F1 9.2 Tf")
                stream_cmds.append("0.15 0.20 0.30 rg")
            stream_cmds.append(f"48 {y} Td ({_escape_pdf_text(text[:102])}) Tj")
            stream_cmds.append("ET")
            y -= 14

        stream_bytes = "\n".join(stream_cmds).encode("latin-1", "replace")
        content_obj = (
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream"
        )
        content_id = add_obj(content_obj)
        page_obj = (
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_reg_id} 0 R /F2 {font_bold_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_obj))

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [ {kids_str} ] /Count {len(page_ids)} >>".encode("ascii")

    # Assemble xref table
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: List[int] = [0]
    for idx, obj_body in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{idx} 0 obj\n".encode("ascii"))
        out.extend(obj_body)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return bytes(out)
