"""
XDMF Writer for Biot poroelasticity simulation results.

Generates XDMF (XML) descriptor files that reference data stored in a
companion HDF5 file.  The output is compatible with ParaView, VisIt,
and other XDMF-capable post-processors.

The writer creates a *Temporal Collection* containing one ``Grid`` per
time step, with both point-data (displacement, pressure, von Mises)
and optional cell-data support.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any
from xml.dom import minidom
from xml.etree import ElementTree as ET

import h5py
import numpy as np

logger = logging.getLogger(__name__)

# VTK cell type → XDMF topology type name and nodes-per-cell
_VTK_TO_XDMF_TOPO: dict[int, tuple[str, int]] = {
    5: ("Triangle", 3),
    9: ("Quadrilateral", 4),
    10: ("Tetrahedron", 4),
    12: ("Hexahedron", 8),
    13: ("Wedge", 6),
    14: ("Pyramid", 5),
    24: ("Tetrahedron_10", 10),
    25: ("Hexahedron_20", 20),
    29: ("Hexahedron_27", 27),
}


class XDMFWriter:
    """Generate XDMF files from an HDF5 results file.

    Parameters
    ----------
    hdf5_path : str | Path
        Path to the HDF5 file written by :class:`HDF5Manager`.
    """

    def __init__(self, hdf5_path: str | Path) -> None:
        self.hdf5_path = Path(hdf5_path)
        self.hdf5_filename = self.hdf5_path.name

    # ------------------------------------------------------------------

    def write(self, output_path: str | Path | None = None) -> Path:
        """Write the XDMF file.

        Parameters
        ----------
        output_path : str | Path, optional
            Destination ``.xdmf`` file.  Defaults to sibling of the
            HDF5 file with the same stem.

        Returns
        -------
        Path
            Written XDMF file path.
        """
        if output_path is None:
            output_path = self.hdf5_path.with_suffix(".xdmf")
        output_path = Path(output_path)

        with h5py.File(self.hdf5_path, "r") as f:
            vertices = f["mesh/vertices"]
            cells = f["mesh/cells"]
            cell_types = f["mesh/cell_types"]

            n_vertices = vertices.shape[0]
            n_cells = cells.shape[0]
            nodes_per_cell = cells.shape[1]

            # Determine XDMF topology type from first cell type
            vtk_id = int(cell_types[0])
            topo_name, _ = _VTK_TO_XDMF_TOPO.get(vtk_id, ("Mixed", nodes_per_cell))

            times = f["time"][:]
            n_timesteps = len(times)

            # Field shapes
            has_displacement = "fields/displacement" in f
            has_pressure = "fields/pressure" in f
            has_von_mises = "fields/von_mises" in f

            n_disp_nodes = f["fields/displacement"].shape[1] if has_displacement else 0

        # -- Build XML tree ------------------------------------------------
        xdmf = ET.Element("Xdmf", Version="3.0")
        xdmf.set("xmlns:xi", "http://www.w3.org/2001/XInclude")

        domain_el = ET.SubElement(xdmf, "Domain")

        # Temporal collection
        collection = ET.SubElement(
            domain_el,
            "Grid",
            Name="TimeSeries",
            GridType="Collection",
            CollectionType="Temporal",
        )

        for ti in range(n_timesteps):
            grid = ET.SubElement(collection, "Grid", Name=f"Step_{ti:06d}")

            # Time
            time_el = ET.SubElement(grid, "Time", Value=f"{times[ti]:.10e}")

            # Topology
            topo_el = ET.SubElement(
                grid,
                "Topology",
                TopologyType=topo_name,
                NumberOfElements=str(n_cells),
            )
            topo_data = ET.SubElement(
                topo_el,
                "DataItem",
                Dimensions=f"{n_cells} {nodes_per_cell}",
                NumberType="Int",
                Precision="8",
                Format="HDF",
            )
            topo_data.text = f"{self.hdf5_filename}:/mesh/cells"

            # Geometry (3D coordinates)
            geom_el = ET.SubElement(grid, "Geometry", GeometryType="XYZ")
            geom_data = ET.SubElement(
                geom_el,
                "DataItem",
                Dimensions=f"{n_vertices} 3",
                NumberType="Float",
                Precision="8",
                Format="HDF",
            )
            geom_data.text = f"{self.hdf5_filename}:/mesh/vertices"

            # -- Point data: Displacement (vector) -------------------------
            if has_displacement:
                attr_disp = ET.SubElement(
                    grid,
                    "Attribute",
                    Name="Displacement",
                    AttributeType="Vector",
                    Center="Node",
                )
                disp_data = ET.SubElement(
                    attr_disp,
                    "DataItem",
                    ItemType="HyperSlab",
                    Dimensions=f"{n_disp_nodes} 3",
                    Type="HyperSlab",
                )
                # HyperSlab: start, stride, count
                slab_desc = ET.SubElement(
                    disp_data,
                    "DataItem",
                    Dimensions="3 3",
                    Format="XML",
                )
                slab_desc.text = (
                    f"{ti} 0 0  "   # start
                    f"1 1 1  "      # stride
                    f"1 {n_disp_nodes} 3"  # count
                )
                slab_src = ET.SubElement(
                    disp_data,
                    "DataItem",
                    Dimensions=f"{n_timesteps} {n_disp_nodes} 3",
                    NumberType="Float",
                    Precision="8",
                    Format="HDF",
                )
                slab_src.text = f"{self.hdf5_filename}:/fields/displacement"

            # -- Point data: Pressure (scalar) -----------------------------
            if has_pressure:
                attr_p = ET.SubElement(
                    grid,
                    "Attribute",
                    Name="Pressure",
                    AttributeType="Scalar",
                    Center="Node",
                )
                p_data = ET.SubElement(
                    attr_p,
                    "DataItem",
                    ItemType="HyperSlab",
                    Dimensions=str(n_disp_nodes),
                    Type="HyperSlab",
                )
                p_slab = ET.SubElement(
                    p_data,
                    "DataItem",
                    Dimensions="2 2",
                    Format="XML",
                )
                p_slab.text = (
                    f"{ti} 0  "
                    f"1 1  "
                )
                # Actually need 3 rows for start/stride/count
                p_slab.set("Dimensions", "3 2")
                p_slab.text = (
                    f"{ti} 0  "
                    f"1 1  "
                    f"1 {n_disp_nodes}"
                )
                p_src = ET.SubElement(
                    p_data,
                    "DataItem",
                    Dimensions=f"{n_timesteps} {n_disp_nodes}",
                    NumberType="Float",
                    Precision="8",
                    Format="HDF",
                )
                p_src.text = f"{self.hdf5_filename}:/fields/pressure"

            # -- Point data: Von Mises (scalar) ----------------------------
            if has_von_mises:
                attr_vm = ET.SubElement(
                    grid,
                    "Attribute",
                    Name="VonMises",
                    AttributeType="Scalar",
                    Center="Node",
                )
                vm_data = ET.SubElement(
                    attr_vm,
                    "DataItem",
                    ItemType="HyperSlab",
                    Dimensions=str(n_disp_nodes),
                    Type="HyperSlab",
                )
                vm_slab = ET.SubElement(
                    vm_data,
                    "DataItem",
                    Dimensions="3 2",
                    Format="XML",
                )
                vm_slab.text = (
                    f"{ti} 0  "
                    f"1 1  "
                    f"1 {n_disp_nodes}"
                )
                vm_src = ET.SubElement(
                    vm_data,
                    "DataItem",
                    Dimensions=f"{n_timesteps} {n_disp_nodes}",
                    NumberType="Float",
                    Precision="8",
                    Format="HDF",
                )
                vm_src.text = f"{self.hdf5_filename}:/fields/von_mises"

        # -- Write prettified XML ------------------------------------------
        rough_string = ET.tostring(xdmf, encoding="unicode")
        dom = minidom.parseString(rough_string)
        pretty_xml = dom.toprettyxml(indent="  ", encoding=None)

        # Remove extra XML declaration line minidom adds
        lines = pretty_xml.split("\n")
        if lines and lines[0].startswith("<?xml"):
            lines[0] = '<?xml version="1.0" encoding="utf-8"?>'

        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text("\n".join(lines), encoding="utf-8")

        logger.info("XDMF file written: %s", output_path)
        return output_path


# ------------------------------------------------------------------
# Convenience
# ------------------------------------------------------------------


def write_xdmf(hdf5_path: str | Path, output_path: str | Path | None = None) -> Path:
    """One-call wrapper: generate XDMF from an existing HDF5 file."""
    writer = XDMFWriter(hdf5_path)
    return writer.write(output_path)
