"""Bake georeferenced NPD/SODIR CO2 Atlas ESRI rasters (SINTEF mirror).

Usage: python scripts/bake_co2_atlas.py <extracted-co2atlas-directory>
Requires numpy. Source cells are sampled by geographic coordinates,
not array indices: top and thickness rasters have DIFFERENT origins/extents.
The coarse active mask requires all four corners to have both valid maps.
Missing values are filled only to make interpolation finite OUTSIDE the mask.
"""
from pathlib import Path
import sys, json, hashlib
import numpy as np
SOURCE='https://www.sintef.no/contentassets/124f261f170947a6bc51dd76aea66129/co2atlas.zip'
NAMES={'Utsirafm':'Utsira','Skadefm':'Skade','Gassumfm':'Gassum','Statfjordfm':'Statfjord'}

def read_raster(path):
    with path.open() as f:
        meta={k.lower():float(v) for k,v in (next(f).split() for _ in range(6))}
        data=np.loadtxt(f)
    assert data.shape==(int(meta['nrows']),int(meta['ncols']))
    data[(data==meta['nodata_value']) | ~np.isfinite(data)]=np.nan
    return meta,data

def sample(meta,data,x,y):
    # ASCII row zero is northernmost; node grid row zero is south (y increases).
    cols=np.floor((x-meta['xllcorner'])/meta['cellsize']).astype(int)
    rows=int(meta['nrows'])-1-np.floor((y-meta['yllcorner'])/meta['cellsize']).astype(int)
    valid=(cols>=0)&(cols<data.shape[1])&(rows>=0)&(rows<data.shape[0])
    out=np.full(x.shape,np.nan)
    out[valid]=data[rows[valid],cols[valid]]
    return out

def bake(directory,formation,name):
    tp=directory/(formation+'_top'); hp=directory/(formation+'_thickness')
    tm,t=read_raster(tp);hm,h=read_raster(hp)
    # Common geographic envelope, then crop to valid overlapping source samples.
    yy,xx=np.indices(t.shape)
    x=tm['xllcorner']+(xx+.5)*tm['cellsize'];y=tm['yllcorner']+(t.shape[0]-yy-.5)*tm['cellsize']
    hh=sample(hm,h,x,y);valid=np.isfinite(t)&np.isfinite(hh)&(hh>0)
    assert valid.any()
    x0,x1=float(x[valid].min()),float(x[valid].max());y0,y1=float(y[valid].min()),float(y[valid].max())
    length,width=x1-x0,y1-y0;span=max(length,width)
    nu=max(3,round(length/span*50)+1);nv=max(3,round(width/span*50)+1)
    gx,gy=np.meshgrid(np.linspace(x0,x1,nu),np.linspace(y0,y1,nv))
    tops=sample(tm,t,gx,gy);thickness=sample(hm,h,gx,gy)
    good=np.isfinite(tops)&np.isfinite(thickness)&(thickness>0)
    active=good[:-1,:-1]&good[:-1,1:]&good[1:,:-1]&good[1:,1:]
    assert active.sum()>20
    # Share a nearest VALID paired sample; never interpolate through NODATA.
    valid_nodes=np.argwhere(good)
    for j,i in np.argwhere(~good):
        nearest=valid_nodes[np.argmin(np.sum((valid_nodes-[j,i])**2,axis=1))]
        tops[j,i]=tops[tuple(nearest)];thickness[j,i]=thickness[tuple(nearest)]
    datum=float(t[valid].min())
    result=dict(name=name+' Formation',credit='Norwegian Petroleum Directorate / SODIR — CO2 Storage Atlas; distributed by SINTEF',source_url=SOURCE,license='NLOD 2.0',license_url='https://www.sodir.no/fakta/data-og-analyser/apne-data/',
      source_files={tp.name:hashlib.sha256(tp.read_bytes()).hexdigest(),hp.name:hashlib.sha256(hp.read_bytes()).hexdigest()},
      processing='Nearest source samples on a regular geographic node grid; active cells require valid top and positive thickness at all four corners. Outside-mask nearest fill only. Top elevations shifted by datum; regional atlas resolution, not full reservoir grid.',
      grid_dims=f'{int(tm["ncols"])}x{int(tm["nrows"])} top raster',source_cellsize_m=tm['cellsize'],nu=nu,nv=nv,length_m=length,width_m=width,
      origin_xy_m=[x0,y0],top_elevation_datum_m=round(datum,2),mean_depth_m=round(float(-t[valid].mean()),1),mean_thickness_m=round(float(hh[valid].mean()),1),max_thickness_m=round(float(hh[valid].max()),1),relief_m=round(float(tops[good].max()-tops[good].min()),1),active_fraction=round(float(active.mean()),4),
      top=np.round(tops-datum,2).tolist(),thickness=np.round(thickness,2).tolist(),active=active.astype(int).tolist())
    target=Path(__file__).resolve().parents[1]/'frontend/src/lib/reservoir-grids'/f'{name.lower()}.json'
    target.write_text(json.dumps(result,separators=(',',':'),allow_nan=False)+'\n',encoding='utf-8')
    print(name,nu,nv,'active',int(active.sum()),'extent',length,width,'mean thickness',result['mean_thickness_m'])
    return result

if __name__=='__main__':
    for formation,name in NAMES.items(): bake(Path(sys.argv[1]),formation,name)
