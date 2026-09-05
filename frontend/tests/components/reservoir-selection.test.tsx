import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReservoirGallery } from "@/components/ui/reservoir-gallery";
import { ReservoirPreview } from "@/components/ui/reservoir-preview";

describe("reservoir selection",()=>{
  it("searches by region and keeps selection explicit when filtered out",()=>{
    render(<ReservoirGallery selectedId="volve" onSelect={vi.fn()}/>);
    fireEvent.change(screen.getByRole("textbox",{name:"Search reservoirs"}),{target:{value:"Brazil"}});
    expect(screen.getByRole("status")).toHaveTextContent("Selected: Volve");
    expect(screen.getByRole("radio",{name:"Custom geometry"})).toHaveAttribute("tabindex","0");
    expect(screen.queryByRole("radio",{name:/Groningen/})).toBeNull();
    expect(screen.getByRole("radio",{name:/Namorado/})).toBeVisible();
  });
  it("filters real geometry and selects by keyboard",()=>{
    const onSelect=vi.fn();
    HTMLElement.prototype.scrollIntoView=vi.fn();
    render(<ReservoirGallery onSelect={onSelect}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Geometry source"}),{target:{value:"real"}});
    expect(screen.getAllByRole("radio")).toHaveLength(10);
    expect(screen.queryByRole("radio",{name:/Ekofisk/})).toBeNull();
    fireEvent.keyDown(screen.getByRole("radio",{name:"Custom geometry"}),{key:"End"});
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({id:"statfjord-atlas"}));
  });
  it("changes preview identity with the selection and labels parametric shapes",()=>{
    const {rerender}=render(<ReservoirPreview config={{reservoirId:"volve",length:5400,width:5000,height:108}}/>);
    expect(screen.getByRole("heading",{name:"Volve"})).toBeVisible();
    expect(screen.getByText("Open-data geometry")).toBeVisible();
    rerender(<ReservoirPreview config={{reservoirId:"ekofisk",length:10000,width:6000,height:300}}/>);
    expect(screen.getByRole("heading",{name:"Ekofisk"})).toBeVisible();
    expect(screen.getByText("Parametric approximation")).toBeVisible();
  });
});
