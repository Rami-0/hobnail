# Tabular figures for digits only: drop punctuation from the tnum lookups so
# "1.7", "2,3", "05:05" and "16%" keep their proportional marks.
from fontTools.ttLib import TTFont
f=TTFont('/w/in.woff2')
g=f['GSUB'].table
DIG={'zero','one','two','three','four','five','six','seven','eight','nine'}
done=set()
for fr in g.FeatureList.FeatureRecord:
    if fr.FeatureTag!='tnum': continue
    for li in fr.Feature.LookupListIndex:
        if li in done: continue
        done.add(li)
        for st in g.LookupList.Lookup[li].SubTable:
            st=getattr(st,'ExtSubTable',st)
            m=st.mapping
            for k in [k for k in m if k not in DIG]:
                print('drop',li,k,'->',m[k]); del m[k]
            print('keep',li,sorted(m))
f.flavor='woff2'
f.save('/o/out.woff2')
